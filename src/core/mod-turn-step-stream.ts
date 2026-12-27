import { AsyncLocalStorage } from "node:async_hooks";
import type { MiddlewareRegistry } from "../extensions/middleware.js";

export type TurnStepChunk =
  | { readonly kind: "text" | "thinking"; readonly index: number; readonly text: string }
  | { readonly kind: "tool"; readonly index: number; readonly id: string; readonly name: string }
  | { readonly kind: "input"; readonly index: number; readonly json: string }
  | { readonly kind: "stop"; readonly stopReason: string | null; readonly usage: unknown }
  | { readonly kind: "engine"; readonly ref: number };
type Data = Record<string, unknown>;
type Outlet = (chunk: TurnStepChunk) => void;
type Handler = (engine: unknown, input: Data, next: never) => unknown;
type Continue = ((input: Data) => Promise<unknown>) & { to?(input: Data, tier: string): Promise<unknown> };

const outlets = new AsyncLocalStorage<Outlet>(), streaming = new WeakMap<MiddlewareRegistry, number>();
const REQUIRED: Readonly<Record<string, readonly string[]>> = { text: ["text"], thinking: ["text"], tool: ["id", "name"], input: ["json"], stop: [], engine: [] };
const MAX_CHUNK = 1024 * 1024;

export const isStreamHandler = (handler: unknown): boolean => typeof handler === "function" && Object.prototype.toString.call(handler) === "[object AsyncGeneratorFunction]";
export const streamsTurnStep = (registry: MiddlewareRegistry): boolean => (streaming.get(registry) ?? 0) > 0;
export const withTurnStepOutlet = <T>(outlet: Outlet, work: () => Promise<T>): Promise<T> => outlets.run(outlet, work);
export const pushTurnStepChunk = (chunk: TurnStepChunk): void => outlets.getStore()?.(chunk);

export function trackTurnStepStream(registry: MiddlewareRegistry, signal: AbortSignal): void {
  if (signal.aborted) return;
  streaming.set(registry, (streaming.get(registry) ?? 0) + 1);
  signal.addEventListener("abort", () => { streaming.set(registry, (streaming.get(registry) ?? 1) - 1); }, { once: true });
}

function checked(value: unknown): TurnStepChunk {
  const chunk = value as Data | undefined, fields = chunk && REQUIRED[String(chunk["kind"])];
  if (!fields || !fields.every(field => typeof chunk[field] === "string" && chunk[field].length <= MAX_CHUNK) || ["tool", "input"].includes(String(chunk["kind"])) && !Number.isInteger(chunk["index"])) throw new Error("turn.step: pezzo della risposta non valido");
  return chunk as unknown as TurnStepChunk;
}

class Beneath {
  private readonly waiting: TurnStepChunk[] = [];
  private wake: () => void = () => {};
  private redirected: Outlet | undefined;
  private settled = false;
  readonly result: Promise<unknown>;
  readonly stream: AsyncGenerator<TurnStepChunk, unknown> & { readonly result: Promise<unknown> };

  constructor(start: () => Promise<unknown>) {
    this.result = withTurnStepOutlet(chunk => { if (this.redirected) this.redirected(chunk); else { this.waiting.push(chunk); this.wake(); } }, start).finally(() => { this.settled = true; this.wake(); });
    this.result.catch(() => {});
    this.stream = Object.assign(this.read(), { result: this.result });
  }

  async forward(outlet: Outlet): Promise<void> {
    this.redirected = outlet;
    for (const chunk of this.waiting.splice(0)) outlet(chunk);
    await this.finished();
  }

  async finished(): Promise<void> { await this.result.catch(() => {}); }

  private async *read(): AsyncGenerator<TurnStepChunk, unknown> {
    while (true) {
      const chunk = this.waiting.shift();
      if (chunk) yield chunk;
      else if (this.settled) return await this.result;
      else await new Promise<void>(resolve => { this.wake = resolve; });
    }
  }
}

export function turnStepStreamHandler(handler: Handler): Handler {
  return async (engine, input, next) => {
    const outlet: Outlet = outlets.getStore() ?? (() => {}), opened: Beneath[] = [], proceed = next as unknown as Continue;
    const open = (start: () => Promise<unknown>) => { const beneath = new Beneath(start); opened.push(beneath); return beneath.stream; };
    const streamed = new Proxy(proceed, {
      apply: (_target, _self, [value]: [Data]) => open(() => proceed(value)),
      get: (target, name) => name === "to" ? (value: Data, tier: string) => open(() => proceed.to!(value, tier)) : Reflect.get(target, name) as unknown,
    });
    try {
      const body = handler(engine, input, streamed as never) as AsyncGenerator<unknown, unknown>;
      for (let step = await body.next(); ; step = await body.next()) {
        if (!step.done) { outlet(checked(step.value)); continue; }
        await Promise.all(opened.map(beneath => beneath.finished()));
        return step.value ?? (opened.length ? undefined : {});
      }
    } catch (error) {
      await opened.at(-1)?.forward(outlet);
      throw error;
    }
  };
}
