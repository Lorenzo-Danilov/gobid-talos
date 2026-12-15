import { collectCandidates } from "./candidate-collector.js";
import { retrieve } from "./context-retriever.js";
import {
  scoreCandidate,
  type ScoreContext,
  type ScoreWeights,
  type TierThresholds,
} from "./context-scorer.js";
import {
  estimateCandidateTokens,
  type ContextCandidate,
  type ContextScore,
} from "./context-candidate.js";
import { packToBudget } from "./budget-allocator.js";
import {
  assembleDevLayout,
  buildDevMissionAnchor,
  buildDevTailAnchor,
  categorizeCandidates,
  renderCodeGraph,
  renderDecisions,
  renderEvidenceBlocks,
  renderFailures,
  renderHandles,
  renderPatchPlan,
  type DevZoneContent,
} from "./dev-context-layout.js";
import { estimateTokens } from "../core/token-estimate.js";

export interface DevCompileInput {
  readonly sessionDir: string;
  readonly scopeId: string;
  readonly userText: string;
  readonly totalTokens?: number;
  readonly now?: number;
  readonly goal?: string;
  readonly stack?: readonly string[];
  readonly scope?: readonly string[];
  readonly done?: string;
  readonly constraints?: readonly string[];
  readonly nextAction?: string;
  readonly requiredTests?: readonly string[];
  readonly recallBlock?: string;
  readonly toolBlock?: string;
  readonly systemBlock?: string;
  readonly weights?: ScoreWeights;
  readonly thresholds?: TierThresholds;
}

export interface DevCompiledContext {
  readonly pack: string;
  readonly selected: readonly ContextScore[];
  readonly tokensUsed: number;
}

const DEV_DEFAULT_TOTAL = 3_000;

const DEV_SHARES = {
  mission: 0.06,
  constraints: 0.06,
  decisions: 0.1,
  codegraph: 0.22,
  failures: 0.18,
  evidence: 0.16,
  patchplan: 0.1,
  recall: 0.06,
  tail: 0.06,
} as const;

export function compileDevContext(input: DevCompileInput): DevCompiledContext {
  const now = input.now ?? Date.now();
  const total = input.totalTokens && input.totalTokens > 0 ? input.totalTokens : DEV_DEFAULT_TOTAL;
  const userTokens = estimateTokens(input.userText);
  const budget = Math.max(0, total - userTokens);
  const share = (pct: number): number => Math.floor(budget * pct);

  const pool = collectCandidates({ sessionDir: input.sessionDir, scopeId: input.scopeId });
  const retrieved = retrieve(pool, { query: input.userText, limit: 40 }).map((r) => r.candidate);

  const ctx: ScoreContext = {
    query: input.userText,
    now,
    tokenBudget: budget,
    ...(input.weights ? { weights: input.weights } : {}),
    ...(input.thresholds ? { thresholds: input.thresholds } : {}),
  };
  const scored = scoreWithNovelty(retrieved, ctx);

  const kept = scored.filter((s) => s.tier !== "low");
  const cands = kept.map((s) => s.candidate);
  const scoreOf = new Map(kept.map((s) => [s.candidate.id, s.score] as const));

  const buckets = categorizeCandidates(cands);

  const pack = (list: readonly ContextCandidate[], maxTokens: number, form: "body" | "handle") =>
    packToBudget(
      list.map((c) => ({ ref: c, tokens: estimateCandidateTokens(c, form), priority: scoreOf.get(c.id) ?? 0 })),
      maxTokens,
    ).included;

  const decisionsSel = pack(buckets.decisions, share(DEV_SHARES.decisions), "handle");
  const codegraphSel = pack(buckets.codegraph, share(DEV_SHARES.codegraph), "handle");
  const failuresSel = pack(buckets.failures, share(DEV_SHARES.failures), "body");
  const evidenceSel = pack(buckets.evidence, share(DEV_SHARES.evidence), "body");
  const patchplanSel = pack(buckets.patchplan, share(DEV_SHARES.patchplan), "handle");

  const usedIds = new Set(
    [...decisionsSel, ...codegraphSel, ...failuresSel, ...evidenceSel, ...patchplanSel].map((c) => c.id),
  );
  const leftovers = cands.filter((c) => !usedIds.has(c.id));
  const recallSel = pack(leftovers, share(DEV_SHARES.recall), "handle");

  const activeDecisions = decisionsSel.map((c) => c.summary || c.subject).slice(0, 4);
  const goal = input.goal ?? input.userText;

  const content: DevZoneContent = {
    ...(input.systemBlock ? { system: input.systemBlock } : {}),
    mission: buildDevMissionAnchor({
      goal,
      ...(input.stack ? { stack: input.stack } : {}),
      ...(input.scope ? { scope: input.scope } : {}),
      ...(input.done ? { done: input.done } : {}),
    }),
    ...(input.constraints?.length
      ? { constraints: renderConstraints(input.constraints) }
      : {}),
    decisions: renderDecisions(decisionsSel),
    codegraph: renderCodeGraph(codegraphSel),
    failures: renderFailures(failuresSel),
    evidence: renderEvidenceBlocks(evidenceSel),
    patchplan: renderPatchPlan(patchplanSel),
    recall: input.recallBlock ?? renderHandles(recallSel),
    ...(input.toolBlock ? { tool: input.toolBlock } : {}),
    tail: buildDevTailAnchor({
      goal,
      ...(input.constraints ? { constraints: input.constraints } : {}),
      ...(activeDecisions.length ? { activeDecisions } : {}),
      ...(input.nextAction ? { nextAction: input.nextAction } : {}),
      ...(input.requiredTests ? { requiredTests: input.requiredTests } : {}),
      recallPolicy: true,
    }),
  };

  const out = assembleDevLayout(content);
  return { pack: out, selected: scored, tokensUsed: estimateTokens(out) };
}


function renderConstraints(constraints: readonly string[]): string {
  const lines = ["INDICE", "1 = vincoli_duri", "", "DEFINIZIONI"];
  let i = 1;
  for (const c of constraints) {
    lines.push(`@vincolo[${i}]: "${c.replace(/\s+/g, " ").trim().replace(/"/g, "'")}"`);
    i += 1;
  }
  lines.push("", "OUTPUT: questi vincoli sono NON negoziabili; una violazione invalida il lavoro.");
  return lines.join("\n");
}

function scoreWithNovelty(candidates: readonly ContextCandidate[], ctx: ScoreContext): readonly ContextScore[] {
  const base = candidates
    .map((c) => scoreCandidate(c, ctx))
    .sort((a, b) => b.score - a.score || a.candidate.id.localeCompare(b.candidate.id));
  const seen: Set<string>[] = [];
  const out: ContextScore[] = [];
  for (const s of base) {
    const rescored = scoreCandidate(s.candidate, ctx, { seenTermSets: seen });
    out.push(rescored);
    if (rescored.tier !== "low") seen.push(new Set(s.candidate.terms));
  }
  return out.sort((a, b) => b.score - a.score || a.candidate.id.localeCompare(b.candidate.id));
}
