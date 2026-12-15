import type { AgentDeps, runTurn } from "../core/agent.js";
import type { ContentPart, EventSink, Provider } from "../core/types.js";
import type { StepPolicy } from "../core/step-policy.js";
import { fusionUnavailableMessage } from "../core/fusion.js";
import { modelEfforts } from "../providers/model-effort.js";
import { cachedModelCatalog } from "../providers/models-dev.js";
import { createJevClient, type JevClient, type JevOutcome } from "./jev.js";
import { decideRoute, prepareRoutes } from "./route.js";
import { admits, decideFocus, FOCUS_ABSTAIN_LIMIT, focusGuidance, isAbstention, type FocusId, type FocusStepRecord } from "./focus.js";
import { COMPUTER_USE_CONSENT } from "../tools/capabilities.js";
import { decideGate, gatedConfirm, type GateDecision } from "./gate.js";
import { createReceiptLog } from "./receipts.js";
import { autopilotTool, fieldPrompt, parseFieldAnswer, type FieldWriter } from "./autopilot.js";

const FOCUS_BUDGET = 8;
const REJECTION = "The host decision did not admit this tool for this step. Replan from the available tools.";

const sessionRoutes = new Map<string, string>();

export function forgetFusionRoute(sessionId: string): void {
  sessionRoutes.delete(sessionId);
}

function latchEntitlement(jev: JevClient, onLost: (reason: "not_entitled" | "rejected") => void): JevClient {
  let lost = false;
  return {
    transport: jev.transport,
    async ask(state, questions, signal): Promise<JevOutcome> {
      if (lost) return { ok: false, reason: "unavailable" };
      const outcome = await jev.ask(state, questions, signal);
      if (!outcome.ok && (outcome.reason === "not_entitled" || outcome.reason === "rejected")) {
        lost = true;
        onLost(outcome.reason);
      }
      return outcome;
    },
  };
}

function inputText(input: string | readonly ContentPart[]): string {
  return typeof input === "string" ? input : input.filter(part => part.type === "text").map(part => part.text).join(" ");
}

export async function runFusionTurn(
  deps: AgentDeps, input: string | readonly ContentPart[], sink: EventSink,
  signal: AbortSignal, run: typeof runTurn,
): Promise<void> {
  const fusion = deps.config.fusion!;
  const env = { ...(deps.fusionHarness?.env ?? {}), ...(deps.env ?? process.env) };
  const status = (label: string): void => sink({ type: "status", label: `Fusion · ${label}` });
  const plain = (): Promise<void> => run({ ...deps, config: { ...deps.config, fusion: null } }, input, sink, signal);
  const base = createJevClient(env);
  if (!base.transport) {
    status(fusionUnavailableMessage("missing_openrouter"));
    return plain();
  }
  const jev = latchEntitlement(base, reason => status(reason === "not_entitled"
    ? fusionUnavailableMessage("not_entitled") : "Jev rejected the credential; continuing without Fusion decisions."));
  const receipt = createReceiptLog(env);
  const transport = base.transport.kind;
  const sessionId = deps.session.id;
  const task = inputText(input);
  let turnDeps: AgentDeps = { ...deps, config: { ...deps.config, fusion: null } };

  const harness = deps.fusionHarness;
  if (harness && fusion.routes.length) {
    const current = harness.config.model;
    let model = sessionRoutes.get(sessionId);
    if (!model && deps.session.nodeCount === 0) {
      const catalog = cachedModelCatalog(env);
      const candidates = prepareRoutes(current, fusion.routes,
        candidate => harness.providers.resolve(candidate) !== undefined, candidate => catalog.get(candidate));
      const decision = await decideRoute({ jev, current, candidates, task, signal });
      receipt({ id: `route-${sessionId}`, sessionId, stage: "route", transport,
        candidates: candidates.map(candidate => candidate.model),
        result: decision.selected ? { kind: "selected", candidate: decision.model } : { kind: "abstained" },
        validation: decision.selected ? "accepted" : "fallback",
        ...(decision.confidence !== undefined ? { confidence: decision.confidence } : {}),
        ...(decision.fit !== undefined ? { fit: decision.fit } : {}),
        ...(decision.fallback ? { fallback: decision.fallback } : {}),
        ...(decision.latencyMs !== undefined ? { latencyMs: decision.latencyMs } : {}) });
      model = decision.model;
      sessionRoutes.set(sessionId, model);
      if (decision.selected && model !== current) status(`route ${model}`);
    }
    const resolved = model && model !== current ? harness.providers.resolve(model) : undefined;
    if (resolved) {
      const efforts = modelEfforts(model!, cachedModelCatalog(env).get(model!));
      const effort = deps.config.effort && efforts.includes(deps.config.effort) ? deps.config.effort : undefined;
      const provider: Provider = { ...resolved.provider, id: resolved.provider.id, models: [resolved.modelId],
        complete: request => resolved.provider.complete({ ...request, model: resolved.modelId, effort }) };
      turnDeps = { ...turnDeps, provider, config: { ...turnDeps.config, model: resolved.modelId, effort: effort ?? "" } };
    } else if (model && model !== current) {
      sessionRoutes.set(sessionId, current);
      status(`route ${model} unavailable, keeping ${current}`);
    }
  }

  if (fusion.focus) {
    const history: FocusStepRecord[] = [];
    let current: FocusId | null = null;
    let calls = 0;
    let abstained = 0;
    const policy: StepPolicy = {
      async beforeStep({ step, tools, signal: stepSignal }) {
        current = null;
        if (calls >= FOCUS_BUDGET || abstained >= FOCUS_ABSTAIN_LIMIT) return null;
        calls += 1;
        const decision = await decideFocus({ jev, task, step, tools, history, signal: stepSignal });
        abstained = isAbstention(decision) ? abstained + 1 : 0;
        const stale = decision.focus !== null && !decision.offered.includes(decision.focus);
        current = stale ? null : decision.focus;
        receipt({ id: `focus-${sessionId}-${step}-${Date.now().toString(36)}`, sessionId, stage: "focus", transport,
          candidates: decision.offered,
          result: current ? { kind: "selected", candidate: current } : { kind: "abstained" },
          validation: current ? "accepted" : stale ? "rejected" : "fallback",
          ...(decision.confidence !== undefined ? { confidence: decision.confidence } : {}),
          ...(decision.fallback || stale ? { fallback: stale ? "stale_tool_bundle" : decision.fallback } : {}),
          ...(decision.latencyMs !== undefined ? { latencyMs: decision.latencyMs } : {}) });
        if (!current) return null;
        status(`focus ${current}`);
        const focus = current;
        return { guidance: focusGuidance(focus), admit: tool => admits(focus, tool), rejection: REJECTION };
      },
      afterStep({ tools, errors }) {
        history.push({ focus: current ?? "all", tools, errors });
      },
    };
    turnDeps = { ...turnDeps, stepPolicy: policy };
  }

  const decideAction = (action: string, detail: string, gateSignal?: AbortSignal) =>
    decideGate({ jev, action, detail, userMessage: task, cwd: deps.config.cwd, signal: gateSignal ?? signal });
  const recordGate = (action: string, decision: GateDecision): void => {
    receipt({ id: `gate-${sessionId}-${Date.now().toString(36)}`, sessionId, stage: "gate", transport,
      candidates: ["allow", "ask", "deny"], result: { kind: "selected", candidate: decision.verdict },
      validation: decision.source === "fallback" ? "fallback" : "accepted",
      observedOutcome: `${action}:${decision.source}${decision.rule ? `:${decision.rule}` : ""}`,
      ...(decision.confidence !== undefined ? { confidence: decision.confidence } : {}),
      ...(decision.destructive !== undefined ? { destructive: decision.destructive } : {}),
      ...(decision.fallback ? { fallback: decision.fallback } : {}),
      ...(decision.latencyMs !== undefined ? { latencyMs: decision.latencyMs } : {}) });
    if (decision.verdict === "deny") {
      status(`blocked ${action}${decision.rule ? ` (rule ${decision.rule})` : decision.destructive !== undefined ? ` (risk ${decision.destructive.toFixed(2)})` : ""}`);
    }
  };
  turnDeps = { ...turnDeps, confirm: gatedConfirm(deps.confirm, fusion.gate, decideAction, recordGate) };
  if (deps.ask) {
    const ask = deps.ask;
    turnDeps = { ...turnDeps, ask: async (question, options, askSignal, request) => {
      if (!options?.includes(COMPUTER_USE_CONSENT)) return ask(question, options, askSignal, request);
      const decision = await decideAction("computer_use", `Read the screen and control mouse and keyboard for this session. ${question}`, askSignal);
      recordGate("computer_use", decision);
      if (decision.verdict === "deny") return options.find(option => option !== COMPUTER_USE_CONSENT) ?? null;
      return ask(question, options, askSignal);
    } };
  }

  if (["browser_read", "browser_click", "browser_type"].every(name => deps.tools.get(name)) && !deps.tools.get("browser_autopilot")) {
    const agent = turnDeps;
    const writeField: FieldWriter = async request => {
      const prompt = fieldPrompt(request);
      try {
        const answer = await agent.provider.complete({ system: prompt.system, messages: [{ role: "user", content: [{ type: "text", text: prompt.user }] }],
          tools: [], model: agent.config.model, maxTokens: 400, signal: request.signal ?? signal, sessionId: `${sessionId}-autopilot` });
        return parseFieldAnswer(answer.text);
      } catch { return null; }
    };
    const pilot = createJevClient(env, { budget: 60 });
    const tools = turnDeps.tools.scoped({});
    tools.register(autopilotTool({ jev: pilot, writeField }));
    turnDeps = { ...turnDeps, tools };
  }

  await run(turnDeps, input, sink, signal);
}
