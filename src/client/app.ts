import { AsyncLocalStorage } from "node:async_hooks";
import { Talos, type Answer, type AskOptions, type IntegrationEdge, type IntegrationMap, type IntegrationNode, type RunEnding, type TalosOptions } from "./client.js";

export interface AppOptions extends TalosOptions {
  readonly kind?: "flow" | "app" | "service";
  readonly framework?: string;
  readonly description?: string;
  readonly url?: string;
}
export interface StepOptions { readonly after?: string | readonly string[]; readonly kind?: "step" | "human" }
export interface TalosStepOptions<State, Update> extends TalosOptions { readonly after?: string | readonly string[]; readonly output: (answer: Answer, state: State) => Update }
export interface LangGraphLike {
  getGraphAsync(): Promise<{ readonly nodes: Readonly<Record<string, unknown>>; readonly edges: readonly { readonly source: string; readonly target: string; readonly data?: string; readonly conditional?: boolean }[] }>;
  stream(input: never, options: never): Promise<AsyncIterable<unknown>>;
}

interface TaskEvent { readonly id: string; readonly name: string; readonly triggers?: unknown; readonly error?: unknown; readonly interrupts?: readonly unknown[] }

const START = "__start__", END = "__end__";
const message = (error: unknown): string => error instanceof Error ? error.message || error.name : String(error);
const list = (value: string | readonly string[] = []): readonly string[] => typeof value === "string" ? [value] : value;

export class App {
  private readonly current = new AsyncLocalStorage<string>();
  private readonly talos: TalosOptions;
  private about: Pick<IntegrationMap, "kind" | "framework" | "description" | "url">;
  private nodes: ReadonlyMap<string, IntegrationNode> = new Map();
  private edges: readonly IntegrationEdge[] = [];
  private control: Talos | undefined;

  constructor(readonly id: string, readonly name: string, { kind = "app", framework, description, url, ...talos }: AppOptions = {}) {
    this.about = { kind, ...(framework ? { framework } : {}), ...(description ? { description } : {}), ...(url ? { url } : {}) };
    this.talos = talos;
  }

  step<Args extends unknown[], Result>(name: string, work: (...args: Args) => Result | Promise<Result>, { after, kind = "step" }: StepOptions = {}): (...args: Args) => Promise<Result> {
    this.declare(name, kind, after);
    return async (...args) => {
      const run = this.current.getStore();
      if (!run) return work(...args);
      const target = { integration: this.id, run, node: name }, step = await this.controller().reportStep(target, "running");
      let result: Result;
      try { result = await work(...args); }
      catch (error) { await this.controller().reportStep(target, "failed", { step, error: message(error) }); throw error; }
      await this.controller().reportStep(target, "completed", { step });
      return result;
    };
  }

  talosStep<State, Update>(name: string, prompt: string | ((state: State) => string), { after, output, ...talos }: TalosStepOptions<State, Update>): (state: State) => Promise<Update> {
    this.declare(name, "talos", after);
    return async state => output(await this.ask(name, typeof prompt === "string" ? prompt : prompt(state), talos), state);
  }

  async ask(name: string, text: string, { onEvent, signal, schema, images, ...talos }: TalosOptions & Omit<AskOptions, "step"> = {}): Promise<Answer> {
    const run = this.current.getStore();
    if (run && this.declare(name, "talos")) await this.register();
    const worker = new Talos({ ...this.talos, ...talos });
    try { return await worker.ask(text, { onEvent, signal, schema, images, ...(run ? { step: { integration: this.id, run, node: name } } : {}) }); }
    finally { await worker.close(); }
  }

  map(): IntegrationMap {
    return { schema: 1, id: this.id, name: this.name, ...this.about, nodes: [...this.nodes.values()], edges: this.edges.filter(edge => this.nodes.has(edge.from) && this.nodes.has(edge.to)) };
  }

  async register(): Promise<void> {
    await this.controller().register(this.map());
  }

  async run<Result>(work: (run: string) => Result | Promise<Result>): Promise<Result> {
    return this.follow(async run => ({ result: await work(run), state: "completed" }));
  }

  async invoke<State = unknown>(graph: LangGraphLike, input: unknown, config: Readonly<Record<string, unknown>> = {}): Promise<State | undefined> {
    await this.readGraph(graph);
    return this.follow(async run => {
      const open = new Map<string, { readonly node: string; readonly step: string }>(), control = this.controller();
      const report = (node: string, state: "running" | "waiting" | "completed" | "failed", extra?: { readonly step: string; readonly error?: string }) => control.reportStep({ integration: this.id, run, node }, state, extra);
      let result: State | undefined, waiting = false;
      try {
        for await (const part of await graph.stream(input as never, { ...config, streamMode: ["tasks", "values"] } as never)) {
          const [mode, event] = part as readonly [string, unknown];
          if (mode === "values") { result = event as State; continue; }
          const task = event as TaskEvent, node = this.nodes.get(task.name);
          if ("triggers" in task) {
            if (node && node.kind !== "talos") open.set(task.id, { node: node.id, step: await report(node.id, "running") });
            continue;
          }
          const paused = Boolean(task.interrupts?.length), started = open.get(task.id);
          waiting ||= paused;
          if (!started) continue;
          await report(started.node, task.error ? "failed" : paused ? "waiting" : "completed", { step: started.step, ...(task.error ? { error: message(task.error) } : {}) });
          if (!paused) open.delete(task.id);
        }
      } catch (error) {
        for (const { node, step } of open.values()) await report(node, "failed", { step, error: message(error) });
        throw error;
      }
      return { result, state: waiting ? "waiting" : "completed" };
    });
  }

  async close(): Promise<void> {
    const { control } = this;
    this.control = undefined;
    await control?.close();
  }

  private async follow<Result>(work: (run: string) => Promise<{ readonly result: Result; readonly state: RunEnding }>): Promise<Result> {
    await this.register();
    const control = this.controller(), run = await control.startRun(this.id);
    let state: RunEnding = "failed";
    try {
      const ended = await this.current.run(run, () => work(run));
      state = ended.state;
      return ended.result;
    } finally { await control.endRun(this.id, run, state); }
  }

  private async readGraph(graph: LangGraphLike): Promise<void> {
    const drawn = await graph.getGraphAsync(), declared = this.nodes;
    this.about = { framework: "LangGraph", ...this.about, kind: "flow" };
    this.nodes = new Map(Object.keys(drawn.nodes).map((id): [string, IntegrationNode] => [id, id === START ? { id, name: "Inizio", kind: "start" } : id === END ? { id, name: "Fine", kind: "end" }
      : { id, kind: declared.get(id)?.kind === "talos" ? "talos" : "step" }]));
    this.edges = drawn.edges.map(({ source, target, data, conditional }) => ({ from: source, to: target, ...(data && data !== target ? { label: data } : {}), ...(conditional ? { conditional: true } : {}) }));
  }

  private declare(name: string, kind: NonNullable<IntegrationNode["kind"]>, after?: string | readonly string[]): boolean {
    const added = !this.nodes.has(name);
    if (added) this.nodes = new Map([...this.nodes, [name, { id: name, kind }]]);
    this.edges = [...this.edges, ...list(after).map(from => ({ from, to: name }))];
    return added;
  }

  private controller(): Talos {
    this.control ??= new Talos(this.talos);
    return this.control;
  }
}
