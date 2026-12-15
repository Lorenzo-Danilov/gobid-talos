import { loadContextStoreSnapshot, type ContextStoreSnapshot } from "./context-snapshot.js";
import {
  scoreCandidate,
  type ScoreContext,
  type ScoreWeights,
  type TierThresholds,
} from "./context-scorer.js";
import {
  type ContextCandidate,
  type ContextScore,
} from "./context-candidate.js";
import { allocateBudget, clampToBudget, type BudgetPolicy } from "./budget-allocator.js";
import {
  assembleLayout,
  layoutOverheadTokens,
  buildMissionAnchor,
  buildTailAnchor,
  type ZoneContent,
} from "./attention-layout.js";
import { lintContext, type LintReport } from "./context-lint.js";
import { planRecall, formatRecallPlan, RECALL_FIRST_POLICY } from "./recall-planner.js";
import { formatRecallTopics } from "./context-clusters.js";
import { computeContextMetrics, type ContextMetrics } from "./context-metrics.js";
import { buildProofChain, renderProofChain, isContinuationRequest } from "./proof-chains.js";
import { computeContextRegret, type ContextRegret } from "./context-regret.js";
import { renderCapsules } from "./expansion-levels.js";
import type { MarketResult } from "./token-market.js";
import { selectWithMarket } from "./context-market-selection.js";
import { packRendered, renderControlLane, renderEvidence, renderHandle, HANDLE_GUIDE, remainingTokens, joinBlocks } from "./context-pack-render.js";
import { capsuleEnabled } from "./context-capsule-store.js";
import { estimateTokens } from "../core/token-estimate.js";

export { selectWithMarket, type MarketSelection, type MarketSelectionInput } from "./context-market-selection.js";

export interface CompileInput {
  readonly planScopeId?: string;
  readonly sessionDir: string;
  readonly scopeId: string;
  readonly projectKey?: string;
  readonly sharedProjectMemory?: boolean;
  readonly userText: string;
  readonly retrievalQuery?: string;
  readonly totalTokens?: number;
  readonly policy?: BudgetPolicy;
  readonly now?: number;
  readonly goal?: string;
  readonly constraints?: readonly string[];
  readonly success?: string;
  readonly nextAction?: string;
  readonly recallBlock?: string;
  readonly toolBlock?: string;
  readonly visionBlock?: string;
  readonly weights?: ScoreWeights;
  readonly thresholds?: TierThresholds;
  readonly snapshot?: ContextStoreSnapshot;
  readonly proofChains?: boolean;
  readonly capsuleMarket?: boolean;
}

export interface CompiledContext {
  readonly pack: string;
  readonly report: LintReport;
  readonly selected: readonly ContextScore[];
  readonly tokensUsed: number;
  readonly metrics: ContextMetrics;
  readonly regret: ContextRegret;
  readonly market?: MarketResult;
}

const DEFAULT_TOTAL = 3_000;

export function compileContext(input: CompileInput): CompiledContext {
  const now = input.now ?? Date.now();
  const total = input.totalTokens !== undefined && Number.isFinite(input.totalTokens)
    ? Math.max(0, Math.floor(input.totalTokens)) : DEFAULT_TOTAL;
  const overhead = layoutOverheadTokens(["mission", "vision", "memory", "evidence", "recall", "tool", "tail"]);
  const alloc = allocateBudget({
    totalTokens: Math.max(0, total - overhead),
    ...(input.policy ? { policy: input.policy } : {}),
  });

  const snapshot = input.snapshot ?? loadContextStoreSnapshot({
    sessionDir: input.sessionDir,
    scopeId: input.scopeId,
    sharedProjectMemory: input.sharedProjectMemory,
    ...(input.planScopeId ? { planScopeId: input.planScopeId } : {}),
    ...(input.projectKey ? { projectKey: input.projectKey } : {}),
  });
  const retrievalQuery = input.retrievalQuery?.trim() || input.userText;
  const recallPlan = planRecall({ userText: input.userText, recallBudget: alloc.recall });
  const retrievedRanked = snapshot.retrieve(retrievalQuery, 40);
  const materializedRecall = recallPlan.needed
    ? snapshot.retrieve(`${recallPlan.query}\n${retrievalQuery}`.trim(), 24)
      .filter((item) => !recallPlan.domains.length || recallPlan.domains.includes(item.candidate.domain))
      .map((item) => item.candidate)
    : [];
  const mandatory = controlLaneCandidates(snapshot.pool, Boolean(input.nextAction));
  const retrieved = mergeCandidates(mandatory, materializedRecall, retrievedRanked.map((r) => r.candidate));
  const hasActiveDecisions = snapshot.pool.some((candidate) =>
    candidate.kind === "decision" && candidate.status === "active" && !candidate.supersededBy);

  const maxRetrieval = retrievedRanked.reduce(
    (max, item) => (item.retrievalScore > max ? item.retrievalScore : max),
    0,
  );
  const retrievalScores = new Map<string, number>();
  if (maxRetrieval > 0) {
    for (const item of retrievedRanked) {
      retrievalScores.set(item.candidate.id, item.retrievalScore / maxRetrieval);
    }
  }

  const ctx: ScoreContext = {
    query: retrievalQuery,
    now,
    tokenBudget: alloc.evidence + alloc.memory,
    ...(retrievalScores.size ? { retrievalScores } : {}),
    ...(input.weights ? { weights: input.weights } : {}),
    ...(input.thresholds ? { thresholds: input.thresholds } : {}),
  };
  const validity = lintContext({ selected: retrieved });
  const validIds = new Set(validity.cleaned.map((candidate) => candidate.id));
  const scored = scoreCandidatesWithNovelty(validity.cleaned, ctx);
  const cleanMandatory = mandatory.filter((candidate) => validIds.has(candidate.id));

  const control = renderControlLane(cleanMandatory, Math.floor(alloc.memory * 0.35));
  const packetBudget = Math.floor(alloc.memory * 0.35);
  const packet = packetBudget > 0
    ? clampToBudget(snapshot.packet(packetBudget * 4), packetBudget) : "";
  const memoryBase = joinBlocks(control.text, packet);
  const memoryBudget = remainingTokens(alloc.memory, memoryBase);

  let proofChainBlock = "";
  let proofCandidates: readonly ContextCandidate[] = [];
  if (input.proofChains && isContinuationRequest(input.userText)) {
    const chain = buildProofChain(scored.filter((score) => score.tier !== "low").map((score) => score.candidate), {
      ...(input.goal ? { goal: input.goal } : {}),
      ...(input.nextAction ? { nextAction: input.nextAction } : {}),
    });
    if (chain) {
      const rendered = renderProofChain(chain);
      if (estimateTokens(rendered) <= Math.floor(alloc.evidence * 0.4)) {
        proofChainBlock = rendered;
        const ids = new Set(chain.links.flatMap((link) => link.id ? [link.id] : []));
        proofCandidates = validity.cleaned.filter((candidate) => ids.has(candidate.id));
      }
    }
  }
  const evidenceBudget = remainingTokens(alloc.evidence, proofChainBlock);
  let evidenceText = "";
  let memoryText = "";
  let evidenceCandidates: readonly ContextCandidate[] = [];
  let memoryCandidates: readonly ContextCandidate[] = [];
  let market: MarketResult | undefined;

  if (input.capsuleMarket) {
    const selection = selectWithMarket({
      scored,
      ...(retrievalScores.size ? { retrievalScores } : {}),
      evidenceBudget, memoryBudget, now,
    });
    market = selection.market;
    const byId = new Map(scored.map((score) => [score.candidate.id, score.candidate]));
    evidenceCandidates = selection.evidence.map((capsule) => byId.get(capsule.header.id)!);
    memoryCandidates = selection.memory.map((capsule) => byId.get(capsule.header.id)!);
    evidenceText = renderCapsules(selection.evidence);
    memoryText = renderCapsules(selection.memory);
  } else {
    const high = scored.filter((score) => score.tier === "high").map((score) => score.candidate);
    const evidence = packRendered(high, renderEvidence, evidenceBudget);
    const overflowIds = new Set(evidence.excluded.map((candidate) => candidate.id));
    const handles = scored.filter((score) => score.tier === "mid" || overflowIds.has(score.candidate.id))
      .map((score) => score.candidate);
    const memory = packRendered(handles, renderHandle, memoryBudget, { before: HANDLE_GUIDE });
    evidenceCandidates = evidence.included;
    memoryCandidates = memory.included;
    evidenceText = evidence.text;
    memoryText = memory.text;
  }

  const renderedCandidates = mergeCandidates(control.included, proofCandidates, evidenceCandidates, memoryCandidates);
  const activeDecisions = renderedCandidates.filter((candidate) => candidate.kind === "decision")
    .map((candidate) => candidate.summary).slice(0, 4);
  const goal = input.goal ?? input.userText;
  const topics = process.env["TALOS_RECALL_CLUSTER"] === "1" || capsuleEnabled() ? formatRecallTopics(snapshot.topics?.(retrievalQuery) ?? []) : "";
  const autoRecall = (recallPlan.needed
    ? `${formatRecallPlan(recallPlan)}\n@recall[materializzato]: ${materializedRecall.length} candidati caricati prima della chiamata\n\n${RECALL_FIRST_POLICY}`
    : RECALL_FIRST_POLICY) + (topics ? "\n" + topics : "");

  const content: ZoneContent = {
    mission: buildMissionAnchor({
      goal,
      ...(input.constraints ? { constraints: input.constraints } : {}),
      ...(input.success ? { success: input.success } : {}),
    }, alloc.mission),
    ...(input.visionBlock ? { vision: clampToBudget(input.visionBlock, alloc.vision) } : {}),
    memory: joinBlocks(memoryBase, memoryText),
    evidence: joinBlocks(proofChainBlock, evidenceText),
    recall: clampToBudget(input.recallBlock ?? autoRecall, alloc.recall),
    ...(input.toolBlock ? { tool: clampToBudget(input.toolBlock, alloc.tool) } : {}),
    tail: buildTailAnchor({
      goal,
      ...(input.constraints ? { constraints: input.constraints } : {}),
      ...(activeDecisions.length ? { activeDecisions } : {}),
      ...(input.nextAction ? { nextAction: input.nextAction } : {}),
      recallPolicy: true,
    }, alloc.tail),
  };
  const pack = assembleLayout(content);
  const finalLint = lintContext({
    selected: renderedCandidates,
    tokenBudget: total,
    renderedTokens: estimateTokens(pack),
    hasVision: Boolean(content.vision) || renderedCandidates.some((candidate) => candidate.domain === "vision"),
    hasActiveDecisions,
  });
  const report: LintReport = {
    ...finalLint,
    findings: [...validity.findings, ...finalLint.findings],
    ok: validity.ok && finalLint.ok,
  };
  const includedIds = new Set(report.cleaned.map((candidate) => candidate.id));
  const evidenceIds = new Set(evidenceCandidates.map((candidate) => candidate.id));
  const metrics = computeContextMetrics({ scored, pack, report, includedIds, evidenceIds });
  const regret = computeContextRegret({
    scored, report, metrics, includedIds,
    recallPlannedButUnused: recallPlan.needed && !materializedRecall.some((candidate) => includedIds.has(candidate.id)),
  });
  return {
    pack, report, selected: scored, tokensUsed: estimateTokens(pack), metrics, regret,
    ...(market ? { market } : {}),
  };
}

function controlLaneCandidates(pool: readonly ContextCandidate[], includeTasks: boolean): readonly ContextCandidate[] {
  const active = pool.filter((candidate) => candidate.status === "active" && !candidate.supersededBy);
  const sorted = (items: readonly ContextCandidate[], limit: number): readonly ContextCandidate[] =>
    [...items].sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id)).slice(0, limit);
  return mergeCandidates(
    includeTasks ? sorted(active.filter((candidate) => candidate.kind === "task" && candidate.dependency), 10) : [],
    sorted(active.filter((candidate) => candidate.kind === "decision"), 6),
    sorted(active.filter((candidate) => candidate.domain === "vision"), 3),
    sorted(active.filter((candidate) => candidate.dependency && candidate.kind !== "task" && candidate.kind !== "decision"), 5),
  ).slice(0, 20);
}

function mergeCandidates(...groups: readonly (readonly ContextCandidate[])[]): readonly ContextCandidate[] {
  const seen = new Set<string>();
  const out: ContextCandidate[] = [];
  for (const group of groups) {
    for (const candidate of group) {
      if (seen.has(candidate.id)) continue;
      seen.add(candidate.id);
      out.push(candidate);
    }
  }
  return out;
}

function scoreCandidatesWithNovelty(candidates: readonly ContextCandidate[], ctx: ScoreContext): readonly ContextScore[] {
  const base = candidates.map((c) => scoreCandidate(c, ctx)).sort((a, b) => b.score - a.score || a.candidate.id.localeCompare(b.candidate.id));
  const seen: Set<string>[] = [];
  const out: ContextScore[] = [];
  for (const s of base) {
    const rescored = scoreCandidate(s.candidate, ctx, { seenTermSets: seen });
    out.push(rescored);
    if (rescored.tier !== "low") seen.push(new Set(s.candidate.terms));
  }
  return out.sort((a, b) => b.score - a.score || a.candidate.id.localeCompare(b.candidate.id));
}
