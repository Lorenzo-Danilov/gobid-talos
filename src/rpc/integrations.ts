import { errorText, isRecord } from "../core/values.js";
import { IntegrationError } from "../integrations/definition.js";
import { RUN_ENDINGS, STEP_STATES, type IntegrationRun, type IntegrationStep, type StepUsage } from "../integrations/runs.js";
import type { Integration, IntegrationStore } from "../integrations/store.js";

export type RpcIntegrationEvent = { readonly type: "integration"; readonly integration?: Integration; readonly run?: IntegrationRun; readonly step?: IntegrationStep };

export interface RpcStepTarget { readonly integration: string; readonly run: string; readonly node: string }
export interface RpcStepSource { sessionId(): string; usage(): StepUsage }

const between = (before: StepUsage, after: StepUsage): StepUsage => ({
  requests: Math.max(0, after.requests - before.requests), inputTokens: Math.max(0, after.inputTokens - before.inputTokens),
  outputTokens: Math.max(0, after.outputTokens - before.outputTokens), costUsd: Math.max(0, after.costUsd - before.costUsd),
});

export class RpcIntegrations {
  private readonly active = new Map<string, { readonly target: RpcStepTarget; readonly step: string; readonly before: StepUsage }>();

  constructor(private readonly store: IntegrationStore, private readonly source: RpcStepSource) {}

  handle(request: Readonly<Record<string, unknown>>): RpcIntegrationEvent {
    const { action, integration, run, node, step, state, error } = request;
    if (action === "register") return { type: "integration", integration: this.store.register(request["map"]) };
    if (action === "run_start") return { type: "integration", run: this.store.startRun(integration, run) };
    if (action === "run_end") {
      const ending = RUN_ENDINGS.find(known => known === state);
      if (!ending) throw new IntegrationError(`state non valido: usa ${RUN_ENDINGS.join(", ")}`);
      return { type: "integration", run: this.store.endRun(integration, run, ending) };
    }
    if (action === "step") {
      const known = STEP_STATES.find(candidate => candidate === state);
      if (!known || typeof node !== "string") throw new IntegrationError(`servono node e state (${STEP_STATES.join(", ")})`);
      return { type: "integration", step: this.store.step(integration, run, { node, state: known, ...(typeof step === "string" ? { step } : {}), ...(typeof error === "string" ? { error } : {}) }) };
    }
    throw new IntegrationError("action deve essere register, run_start, step o run_end");
  }

  target(value: unknown): RpcStepTarget | undefined {
    if (value === undefined) return undefined;
    if (!isRecord(value)) throw new IntegrationError("step deve indicare integration, run e node");
    const map = this.store.read(value["integration"]), run = this.store.run(map.id, value["run"]), node = map.nodes.find(item => item.id === value["node"]);
    if (!node) throw new IntegrationError(`passo sconosciuto nella mappa: ${String(value["node"])}`);
    return { integration: map.id, run: run.id, node: node.id };
  }

  begin(id: string, target: RpcStepTarget): void {
    const before = this.source.usage();
    const step = this.store.step(target.integration, target.run, { node: target.node, state: "running", sessionId: this.source.sessionId() });
    this.active.set(id, { target, step: step.id, before });
  }

  finish(id: string, failure?: string): void {
    const current = this.active.get(id);
    if (!current) return;
    this.active.delete(id);
    const { target, step, before } = current;
    try {
      this.store.step(target.integration, target.run, { step, node: target.node, state: failure === undefined ? "completed" : "failed", sessionId: this.source.sessionId(),
        usage: between(before, this.source.usage()), ...(failure === undefined ? {} : { error: failure }) });
    } catch (error) { process.stderr.write(`[integrazioni] passo non salvato: ${errorText(error)}\n`); }
  }
}
