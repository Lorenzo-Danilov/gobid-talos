import { existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { automationFlowName } from "../core/automation-flows.js";
import { readConfigObject, updateConfigObject } from "../core/config-storage.js";
import { talosConfigDir } from "../core/env-paths.js";
import { errorText } from "../core/values.js";
import { IntegrationError, integrationId, parseIntegrationMap, type IntegrationMap } from "./definition.js";
import { newRunId, runId, withStep, type IntegrationRun, type IntegrationStep, type RunEnding, type StepUpdate } from "./runs.js";

export interface Integration extends IntegrationMap { readonly updatedAt: number; readonly automationFlow?: string }
export interface IntegrationCatalog { readonly integrations: readonly Integration[]; readonly broken: readonly { readonly id: string; readonly reason: string }[] }

const KEPT_RUNS = 200, MAX_INTEGRATIONS = 256, MAP_FILE = "map.json";

function processRuns(pid: number): boolean {
  try { process.kill(pid, 0); return true; }
  catch (error) { return (error as NodeJS.ErrnoException).code === "EPERM"; }
}

export class IntegrationStore {
  private readonly root: string;

  constructor(private readonly env: NodeJS.ProcessEnv) {
    this.root = join(talosConfigDir(env), "integrations");
  }

  register(value: unknown): Integration {
    const map = parseIntegrationMap(value), folder = join(this.root, map.id), flow = automationFlowName(this.env);
    if (!existsSync(folder) && this.ids().length >= MAX_INTEGRATIONS) throw new IntegrationError(`troppe integrazioni: al massimo ${MAX_INTEGRATIONS}`);
    mkdirSync(join(folder, "runs"), { recursive: true, mode: 0o700 });
    const saved: Integration = { ...map, updatedAt: Date.now(), ...(flow ? { automationFlow: flow } : {}) };
    updateConfigObject(join(folder, MAP_FILE), () => ({ ...saved }));
    return saved;
  }

  catalog(): IntegrationCatalog {
    const read = this.ids().map((id): { readonly integration?: Integration; readonly broken?: { readonly id: string; readonly reason: string } } => {
      try { return { integration: this.read(id) }; }
      catch (error) { return { broken: { id, reason: errorText(error) } }; }
    });
    return {
      integrations: read.flatMap(item => item.integration ?? []).sort((first, second) => first.name.localeCompare(second.name)),
      broken: read.flatMap(item => item.broken ?? []),
    };
  }

  read(id: unknown): Integration {
    const name = integrationId(id), file = join(this.root, name, MAP_FILE);
    if (!existsSync(file)) throw new IntegrationError(`integrazione sconosciuta: ${name}`);
    const saved = readConfigObject(file), flow = saved["automationFlow"], at = saved["updatedAt"];
    return { ...parseIntegrationMap(saved), updatedAt: typeof at === "number" ? at : 0, ...(typeof flow === "string" ? { automationFlow: flow } : {}) };
  }

  remove(id: unknown): void {
    rmSync(join(this.root, integrationId(id)), { recursive: true, force: true });
  }

  startRun(id: unknown, requested?: unknown): IntegrationRun {
    const integration = this.read(id), name = requested === undefined ? newRunId() : runId(requested), flow = automationFlowName(this.env);
    const run: IntegrationRun = { id: name, integration: integration.id, state: "running", startedAt: Date.now(), pid: process.pid, steps: [], ...(flow ? { automationFlow: flow } : {}) };
    updateConfigObject(this.runFile(integration.id, name), current => {
      if (Object.keys(current).length) throw new IntegrationError(`esecuzione gia' presente: ${name}`);
      return { ...run };
    });
    this.prune(integration.id);
    return run;
  }

  step(id: unknown, run: unknown, update: StepUpdate): IntegrationStep {
    const integration = this.read(id);
    if (!integration.nodes.some(node => node.id === update.node)) throw new IntegrationError(`passo sconosciuto nella mappa: ${update.node}`);
    let step: IntegrationStep | undefined;
    this.updateRun(integration.id, run, current => {
      const changed = withStep(current, update);
      step = changed.step;
      return changed.run;
    });
    return step!;
  }

  endRun(id: unknown, run: unknown, state: RunEnding): IntegrationRun {
    return this.updateRun(integrationId(id), run, current => {
      if (current.state !== "running") throw new IntegrationError("l'esecuzione e' gia' chiusa");
      return { ...current, state, endedAt: Date.now() };
    });
  }

  run(id: unknown, run: unknown): IntegrationRun {
    const file = this.runFile(integrationId(id), runId(run));
    if (!existsSync(file)) throw new IntegrationError(`esecuzione sconosciuta: ${String(run)}`);
    const saved = readConfigObject(file) as unknown as IntegrationRun;
    if (!Array.isArray(saved.steps) || typeof saved.startedAt !== "number") throw new IntegrationError(`esecuzione illeggibile: ${String(run)}`);
    return saved.state === "running" && !processRuns(saved.pid) ? { ...saved, state: "interrupted" } : saved;
  }

  runs(id: unknown, limit = 50): readonly IntegrationRun[] {
    const name = this.read(id).id;
    return this.runIds(name).flatMap(run => { try { return [this.run(name, run)]; } catch { return []; } })
      .sort((first, second) => second.startedAt - first.startedAt).slice(0, limit);
  }

  private ids(): readonly string[] {
    if (!existsSync(this.root)) return [];
    return readdirSync(this.root, { withFileTypes: true }).filter(entry => entry.isDirectory() && existsSync(join(this.root, entry.name, MAP_FILE))).map(entry => entry.name);
  }

  private runIds(id: string): readonly string[] {
    const folder = join(this.root, id, "runs");
    return existsSync(folder) ? readdirSync(folder).filter(name => name.endsWith(".json")).map(name => name.slice(0, -5)) : [];
  }

  private runFile(id: string, run: string): string {
    return join(this.root, id, "runs", `${run}.json`);
  }

  private updateRun(id: string, run: unknown, change: (current: IntegrationRun) => IntegrationRun): IntegrationRun {
    const file = this.runFile(id, runId(run));
    if (!existsSync(file)) throw new IntegrationError(`esecuzione sconosciuta: ${String(run)}`);
    let next: IntegrationRun | undefined;
    updateConfigObject(file, current => {
      next = change(current as unknown as IntegrationRun);
      return { ...next };
    });
    return next!;
  }

  private prune(id: string): void {
    if (this.runIds(id).length <= KEPT_RUNS) return;
    for (const run of this.runs(id, Infinity).slice(KEPT_RUNS)) if (run.state !== "running") rmSync(this.runFile(id, run.id), { force: true });
  }
}
