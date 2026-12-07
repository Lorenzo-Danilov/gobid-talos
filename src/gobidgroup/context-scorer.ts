import {
  confidenceWeight,
  estimateCandidateTokens,
  type ContextCandidate,
  type ContextScore,
  type ContextScoreFactors,
  type ContextTier,
} from "./context-candidate.js";
import { tokenize } from "./lexical-search.js";


export interface ScoreWeights {
  readonly relevance: number;
  readonly dependency: number;
  readonly trust: number;
  readonly freshness: number;
  readonly novelty: number;
  readonly conflictRisk: number;
  readonly tokenCost: number;
}

export const DEFAULT_WEIGHTS: ScoreWeights = {
  relevance: 1.0,
  dependency: 0.8,
  trust: 0.6,
  freshness: 0.5,
  novelty: 0.4,
  conflictRisk: 1.0,
  tokenCost: 0.3,
};

export interface TierThresholds {
  readonly high: number;
  readonly mid: number;
}

export const DEFAULT_THRESHOLDS: TierThresholds = { high: 1.2, mid: 0.5 };

export interface ScoreContext {
  readonly query: string;
  readonly now: number;
  readonly freshnessHalfLifeMs?: number;
  readonly tokenBudget?: number;
  readonly weights?: ScoreWeights;
  readonly thresholds?: TierThresholds;
  readonly activeDecisionIds?: readonly string[];
  readonly lexScores?: ReadonlyMap<string, number>;
  readonly retrievalScores?: ReadonlyMap<string, number>;
}

const HOUR_MS = 60 * 60 * 1000;
const DEFAULT_HALF_LIFE = 72 * HOUR_MS;
const DEFAULT_BUDGET = 4_000;


function relevanceFactor(
  candidate: ContextCandidate,
  queryTokens: readonly string[],
  lexScore?: number,
): number {
  if (typeof lexScore === "number") return clamp01(lexScore);
  if (!queryTokens.length) return 0;
  const docTokens = new Set(
    tokenize(`${candidate.terms.join(" ")} ${candidate.subject} ${candidate.summary}`),
  );
  if (!docTokens.size) return 0;
  let hits = 0;
  for (const q of queryTokens) if (docTokens.has(q)) hits += 1;
  return clamp01(hits / queryTokens.length);
}

function freshnessFactor(candidate: ContextCandidate, now: number, halfLife: number): number {
  if (!candidate.createdAt) return 0.5;
  const age = Math.max(0, now - candidate.createdAt);
  return clamp01(Math.pow(0.5, age / halfLife));
}

function noveltyFactor(candidate: ContextCandidate, seenTermSets: readonly ReadonlySet<string>[]): number {
  if (!seenTermSets.length) return 1;
  const terms = new Set(candidate.terms);
  if (!terms.size) return 1;
  let maxOverlap = 0;
  for (const seen of seenTermSets) {
    let inter = 0;
    for (const t of terms) if (seen.has(t)) inter += 1;
    const overlap = inter / terms.size;
    if (overlap > maxOverlap) maxOverlap = overlap;
  }
  return clamp01(1 - maxOverlap);
}

function conflictFactor(candidate: ContextCandidate): number {
  if (candidate.status === "superseded") return 1;
  if (candidate.status === "archived") return 0.7;
  if (candidate.supersededBy) return 0.8;
  return 0;
}

function tokenCostFactor(candidate: ContextCandidate, budget: number): number {
  const tokens = estimateCandidateTokens(candidate, "body");
  return clamp01(tokens / Math.max(1, budget));
}


export interface ScoreCandidateOptions {
  readonly seenTermSets?: readonly ReadonlySet<string>[];
}

export function scoreFactors(
  candidate: ContextCandidate,
  ctx: ScoreContext,
  opts: ScoreCandidateOptions = {},
): ContextScoreFactors {
  const queryTokens = tokenize(ctx.query);
  const halfLife = ctx.freshnessHalfLifeMs && ctx.freshnessHalfLifeMs > 0 ? ctx.freshnessHalfLifeMs : DEFAULT_HALF_LIFE;
  const budget = ctx.tokenBudget && ctx.tokenBudget > 0 ? ctx.tokenBudget : DEFAULT_BUDGET;
  const lexScore = ctx.retrievalScores?.get(candidate.id) ?? ctx.lexScores?.get(candidate.id);
  return {
    relevance: relevanceFactor(candidate, queryTokens, lexScore),
    dependency: candidate.dependency ? 1 : 0,
    trust: confidenceWeight(candidate.trust),
    freshness: freshnessFactor(candidate, ctx.now, halfLife),
    novelty: noveltyFactor(candidate, opts.seenTermSets ?? []),
    conflictRisk: conflictFactor(candidate),
    tokenCost: tokenCostFactor(candidate, budget),
  };
}

export function combineScore(factors: ContextScoreFactors, weights: ScoreWeights = DEFAULT_WEIGHTS): number {
  return (
    weights.relevance * factors.relevance +
    weights.dependency * factors.dependency +
    weights.trust * factors.trust +
    weights.freshness * factors.freshness +
    weights.novelty * factors.novelty -
    weights.conflictRisk * factors.conflictRisk -
    weights.tokenCost * factors.tokenCost
  );
}

export function tierFor(score: number, thresholds: TierThresholds = DEFAULT_THRESHOLDS): ContextTier {
  if (score >= thresholds.high) return "high";
  if (score >= thresholds.mid) return "mid";
  return "low";
}

export function scoreCandidate(
  candidate: ContextCandidate,
  ctx: ScoreContext,
  opts: ScoreCandidateOptions = {},
): ContextScore {
  const weights = ctx.weights ?? DEFAULT_WEIGHTS;
  const thresholds = ctx.thresholds ?? DEFAULT_THRESHOLDS;
  const factors = scoreFactors(candidate, ctx, opts);
  const score = combineScore(factors, weights);
  return { candidate, score, factors, tier: tierFor(score, thresholds) };
}

export function scoreCandidates(
  candidates: readonly ContextCandidate[],
  ctx: ScoreContext,
): readonly ContextScore[] {
  const base = candidates.map((c) => ({ c, s: scoreCandidate(c, ctx) }));
  base.sort((a, b) => b.s.score - a.s.score || a.c.id.localeCompare(b.c.id));

  const seen: ReadonlySet<string>[] = [];
  const out: ContextScore[] = [];
  for (const { c } of base) {
    const scored = scoreCandidate(c, ctx, { seenTermSets: seen });
    out.push(scored);
    if (scored.tier !== "low") seen.push(new Set(c.terms));
  }
  out.sort((a, b) => b.score - a.score || a.candidate.id.localeCompare(b.candidate.id));
  return out;
}

function clamp01(v: number): number {
  if (Number.isNaN(v)) return 0;
  if (v < 0) return 0;
  if (v > 1) return 1;
  return v;
}
