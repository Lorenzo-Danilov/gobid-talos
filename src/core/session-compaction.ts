import { compactSessionObserved } from "./session-append.js";
import { shortenedSkillsNote } from "./compaction-skills.js";
import { trackSessionUsage } from "./session-usage.js";
import { maxInputFor, resolveMaxTokens } from "./model-limits.js";
import type { EventSink, Message, CompactionReason } from "./types.js";
import type { Session } from "./session.js";
import { contextWindowFor, estimateMessagesTokens, estimateToolDefinitionTokens, planCompaction, planCompactionMove, protectedExcerpts, repairInstructions, summarizeMessages, verifySummary, withProtectedExcerpts } from "./compaction.js";
import { buildContextLedger, type ContextLedgerInput } from "./context-ledger.js";
import { applyMediaEviction, applyToolResultDemotion, mediaBudgetPolicy, planMediaEviction, planToolResultDemotion, toolIndexPolicy, EMPTY_PLAN } from "./tool-result-index.js";
import { ToolOutputStore } from "./tool-result-store.js";
import { autoCompactThreshold, contextPolicy, workingContextLimits, type ContextPolicy } from "./context-policy.js";
import { checkpointTasks, compactionCheckpoint } from "./compaction-checkpoint.js";
import { gateCompaction } from "./mod-native-events.js";
import { estimateTokens } from "./token-estimate.js";
import { autoCompactionGaveUp, recordAutoCompactionFailure, recordAutoCompactionSuccess, resetAutoCompaction } from "./compaction-giveup.js";
import type { AgentDeps } from "./agent.js";

export function contextTokens(deps: AgentDeps, system = deps.config.system): number {
  return estimateTokens(system)
    + estimateMessagesTokens(deps.session.history())
    + estimateToolDefinitionTokens(deps.tools.defs());
}

export function projectedContextTokens(deps: AgentDeps): number {
  return estimateTokens(deps.config.system) + estimateToolDefinitionTokens(deps.tools.defs())
    + estimateMessagesTokens(projectCompactionMessages(deps, deps.session.history()));
}

export function projectCompactionMessages(deps: AgentDeps, messages: readonly Message[]): readonly Message[] {
  const { config, session } = deps;
  const env = deps.env ?? process.env;
  const policy = toolIndexPolicy(env, contextWindowFor(config.model, config.contextWindow));
  const store = policy.enabled && config.sessionDir
    ? ToolOutputStore.open(config.sessionDir, config.roomStoreId ?? session.id) : null;
  const demotion = store ? planToolResultDemotion({ messages, policy, archivedId: id => store.byCallId(id)?.id ?? null }) : EMPTY_PLAN;
  const media = planMediaEviction({ messages, policy: mediaBudgetPolicy(env) });
  return applyToolResultDemotion(applyMediaEviction(messages, media), demotion);
}

export const pendingCompaction = new WeakMap<Session, Promise<boolean>>();

const pendingCompactContext = new WeakMap<Session, string>();
export function takeCompactSessionContext(session: Session): string {
  const context = pendingCompactContext.get(session) ?? "";
  pendingCompactContext.delete(session);
  return context;
}
export const sessionContextFrames = new WeakMap<Session, ContextLedgerInput>();

export function autoCompactAt(config: AgentDeps["config"], policy: ContextPolicy): number | null {
  if (!config.compaction.enabled) return null;
  return autoCompactThreshold(policy, workingContextLimits(policy,
    contextWindowFor(config.model, config.contextWindow), config.compaction.reserveTokens,
    resolveMaxTokens(config.maxTokens, config.model), maxInputFor(config.model), config.compaction.autoCompactTokens));
}

export async function maybeCompact(
  deps: AgentDeps,
  signal: AbortSignal,
  sink: EventSink,
  anchors: readonly string[] = [],
  dynamicContext = "",
  savedTokens = 0,
  system = deps.config.system,
  calibration = 1,
): Promise<void> {
  const { compaction } = deps.config;
  const inFlight = pendingCompaction.get(deps.session);
  const policy = contextPolicy(deps.env ?? process.env);
  const limits = workingContextLimits(policy,
    contextWindowFor(deps.config.model, deps.config.contextWindow), compaction.reserveTokens,
    resolveMaxTokens(deps.config.maxTokens, deps.config.model), maxInputFor(deps.config.model), compaction.autoCompactTokens);
  const move = planCompactionMove({
    enabled: compaction.enabled,
    tokens: Math.max(0, contextTokens(deps, system) + estimateTokens(dynamicContext) - Math.max(0, savedTokens)) * calibration,
    contextWindow: limits.active,
    reserveTokens: 0,
    inFlight: Boolean(inFlight),
    speculativeFraction: autoCompactThreshold(policy, limits) / Math.max(1, limits.active),
  });

  if (move === "none" || move !== "await" && autoCompactionGaveUp(deps.session)) return;
  if (move === "await") {
    await inFlight;
    return;
  }
  const attempt = compactNow(deps, signal, sink, undefined, anchors).then(done => { recordAutoCompactionSuccess(deps.session); return done; }, error => {
    if (!signal.aborted) sink({ type: "status", category: "context", label: recordAutoCompactionFailure(deps.session, error) });
    return false;
  });
  if (move === "now") await attempt;
}

export async function compactNow(
  deps: AgentDeps,
  signal: AbortSignal,
  sink: EventSink,
  instructions?: string,
  anchors: readonly string[] = [],
  reason: CompactionReason = instructions ? "manual" : "auto",
): Promise<boolean> {
  let pending = pendingCompaction.get(deps.session);
  while (pending) {
    const done = await pending;
    if (!instructions || signal.aborted) return done;
    pending = pendingCompaction.get(deps.session);
  }
  if (signal.aborted) return false;
  let resolveTask!: (result: boolean) => void, rejectTask!: (error: unknown) => void;
  const task = new Promise<boolean>((resolve, reject) => { resolveTask = resolve; rejectTask = reject; });
  pendingCompaction.set(deps.session, task);
  const perform = async () => {
    let hookInstructions = "";
    const agentType = deps.config.contextSources?.agents?.[0]?.agentType;
    const agentFields = deps.config.roomNamespace
      ? { agent_id: deps.config.roomNamespace, ...(agentType !== undefined ? { agent_type: agentType } : {}) }
      : {};
    if (deps.host?.hasHandlers("lifecycle")) {
      const before = await deps.host.emit("lifecycle", { event: "PreCompact", data: { source: instructions ? "manual" : "auto", matcher: instructions ? "manual" : "auto", ...agentFields }, signal });
      if (before.some(output => output.block) || signal.aborted) return false;
      hookInstructions = before.map(output => output.systemAppend).filter(Boolean).join("\n");
    }
    const gate = deps.tools.middleware?.has("session.compact") ? await gateCompaction(deps.tools.middleware, { trigger: instructions ? "manual" : "auto",
      ...(instructions ? { instructions } : {}), ...(deps.kingdom?.self ? { agentId: deps.kingdom.self } : {}), messages: deps.session.history() }, signal)
      : { instructions };
    if (gate.skip !== undefined || signal.aborted) return false;
    const done = await performCompaction(deps, signal, sink, [gate.instructions, hookInstructions].filter(Boolean).join("\n") || undefined, anchors, reason);
    if (done) {
      await deps.host?.emit("lifecycle", { event: "PostCompact", data: { source: instructions ? "manual" : "auto", ...agentFields }, signal });
      const started = await deps.host?.emit("lifecycle", { event: "SessionStart", data: { source: "compact", matcher: "compact", ...agentFields }, signal }) ?? [];
      const context = started.map(output => output?.systemAppend).filter(Boolean).join("\n");
      if (context) pendingCompactContext.set(deps.session, [pendingCompactContext.get(deps.session), context].filter(Boolean).join("\n"));
    }
    return done;
  };
  void perform().then(result => { if (reason === "manual" && result) resetAutoCompaction(deps.session); resolveTask(result); }, rejectTask);
  try { return await task; }
  finally { if (pendingCompaction.get(deps.session) === task) pendingCompaction.delete(deps.session); }
}

async function performCompaction(
  deps: AgentDeps, signal: AbortSignal, sink: EventSink,
  instructions?: string, anchors: readonly string[] = [], reason?: CompactionReason,
): Promise<boolean> {
  const { session, config } = deps;
  const provider = trackSessionUsage(deps.provider, config.sessionDir, session.id, sink);
  const previousCompaction = session.lastCompaction;
  const fullChain = session.nodeChain(previousCompaction?.firstKeptId);
  const liveStart = previousCompaction
    ? fullChain.findIndex((node) => node.id === previousCompaction.firstKeptId)
    : 0;
  const chain = previousCompaction && liveStart >= 0 ? fullChain.slice(liveStart) : fullChain;
  const messages = projectCompactionMessages(deps, chain.map((n) => n.message));
  const plan = planCompaction(messages, config.compaction.keepRecentTokens)
    ?? (instructions && previousCompaction?.summary && liveStart >= 0
      ? { cutIndex: 0, toSummarize: [], toKeep: messages } : null);
  if (!plan) return false;
  const firstKept = chain[plan.cutIndex];
  if (!firstKept) return false;
  const snapshotHead = session.head;

  const tokensBefore = projectedContextTokens(deps);
  const model = compactionModel(deps);
  const checkpointBefore = compactionCheckpoint(checkpointTasks(config, session.id, deps.kingdom?.self), messages, plan.cutIndex);
  const summaryInstructions = [instructions, checkpointBefore].filter(Boolean).join("\n\n");
  const base = {
    model,
    maxTokens: Math.min(resolveMaxTokens(config.maxTokens, model), 8_192),
    signal,
    ...(previousCompaction?.summary && liveStart >= 0 ? { previousSummary: previousCompaction.summary } : {}),
  };
  sink(reason ? { type: "compacting", reason } : { type: "compacting" });
  try {
    let summary = await summarizeMessages(provider, plan.toSummarize, {
      ...base,
      ...(summaryInstructions ? { instructions: summaryInstructions } : {}),
    });
    if (!summary) return false;

    let missing = verifySummary(summary, anchors, plan.toKeep);
    const excerptSources: Message[] = [
      ...(previousCompaction?.summary && liveStart >= 0
        ? [{ role: "user" as const, content: [{ type: "text" as const, text: previousCompaction.summary }] }]
        : []),
      ...plan.toSummarize,
    ];
    if (missing.length) {
      const repairEvidence: Message[] = [{ role: "user", content: [{
        type: "text", text: protectedExcerpts(excerptSources, missing).join("\n"),
      }] }];
      const repaired = await summarizeMessages(provider, repairEvidence, {
        ...base,
        previousSummary: summary,
        instructions: repairInstructions(missing, summaryInstructions),
      });
      if (repaired) {
        const stillMissing = verifySummary(repaired, anchors, plan.toKeep);
        if (stillMissing.length <= missing.length) {
          summary = repaired;
          missing = stillMissing;
        }
      }
    }
    if (missing.length) {
      summary = withProtectedExcerpts(summary, protectedExcerpts(excerptSources, missing));
    }

    if (signal.aborted || session.lastCompaction !== previousCompaction
      || !session.nodeChain(snapshotHead ?? undefined).some(node => node.id === snapshotHead)) return false;
    const checkpoint = compactionCheckpoint(checkpointTasks(config, session.id, deps.kingdom?.self), messages, plan.cutIndex);
    if (checkpoint) summary += `\n\n${checkpoint}`;
    const shortenedSkills = shortenedSkillsNote(plan.toSummarize, plan.toKeep, previousCompaction?.summary);
    if (shortenedSkills) summary += `\n\n${shortenedSkills}`;

    await compactSessionObserved(session,summary,firstKept.id,tokensBefore,deps.createExtensionToolContext?.(signal)??{cwd:config.cwd,tools:deps.tools,signal,sessionId:session.id,confirm:deps.confirm});
    const tokensAfter = projectedContextTokens(deps);
    sink({ type: "compacted", tokensBefore, tokensAfter, reason: "summary", summary,
      ...(anchors.length ? { anchors: [...anchors] } : {}) });
    const frame = sessionContextFrames.get(session);
    sink({ type: "context_window", ledger: buildContextLedger({
      model: config.model, contextWindow: config.contextWindow, reserveTokens: config.compaction.reserveTokens,
      workingContextTokens: contextPolicy(deps.env ?? process.env).workingContextTokens,
      autoCompactAt: autoCompactAt(config, contextPolicy(deps.env ?? process.env)),
      system: config.system, ...frame, tools: deps.tools.defs(),
      messages: projectCompactionMessages(deps, session.history()), demoted: null,
      compaction: { ts: session.lastCompaction!.ts, tokensBefore, summary },
    }) });
    return true;
  } finally {
    sink({ type: "compaction_end" });
  }
}

export function withKeepRecentTokens(deps: AgentDeps, keepRecentTokens: number): AgentDeps {
  return { ...deps, config: { ...deps.config, compaction: { ...deps.config.compaction, keepRecentTokens } } };
}

export function compactionModel(deps: AgentDeps): string {
  const raw = ((deps.env ?? process.env)["TALOS_COMPACT_MODEL"] ?? "").trim();
  return raw || deps.config.model;
}
