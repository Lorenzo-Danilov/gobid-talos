import type { ScoreWeights, TierThresholds } from "./context-scorer.js";
import { DEFAULT_WEIGHTS, DEFAULT_THRESHOLDS } from "./context-scorer.js";
import type { ContextMetrics } from "./context-metrics.js";


export interface QualityTargets {
  readonly minUtility: number;
  readonly maxStaleRate: number;
  readonly minEvidenceCoverage: number;
  readonly maxEvidenceCoverage: number;
}

export const DEFAULT_TARGETS: QualityTargets = {
  minUtility: 8,
  maxStaleRate: 0.1,
  minEvidenceCoverage: 0.35,
  maxEvidenceCoverage: 0.75,
};

export interface TuneConfig {
  readonly weights: ScoreWeights;
  readonly thresholds: TierThresholds;
}

export const DEFAULT_CONFIG: TuneConfig = {
  weights: DEFAULT_WEIGHTS,
  thresholds: DEFAULT_THRESHOLDS,
};


export const WEIGHT_BOUNDS: Readonly<Record<keyof ScoreWeights, readonly [number, number]>> = {
  relevance: [0.5, 2.0],
  dependency: [0.3, 1.5],
  trust: [0.2, 1.2],
  freshness: [0.1, 1.0],
  novelty: [0.1, 1.0],
  conflictRisk: [0.5, 2.5],
  tokenCost: [0.05, 0.8],
};

export const HIGH_BOUNDS: readonly [number, number] = [0.6, 1.8];
export const MID_BOUNDS: readonly [number, number] = [0.2, 0.9];

const STEP = 0.1;
const THRESH_STEP = 0.08;

function clamp(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return lo;
  return Math.max(lo, Math.min(hi, v));
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}


export interface TuneAdjustment {
  readonly lever: keyof ScoreWeights | "thresholdHigh" | "thresholdMid";
  readonly delta: number;
  readonly reason: string;
}

export function diagnose(metrics: ContextMetrics, targets: QualityTargets = DEFAULT_TARGETS): TuneAdjustment[] {
  const adj: TuneAdjustment[] = [];

  if (metrics.staleMemoryRate > targets.maxStaleRate) {
    const severity = Math.min(1, (metrics.staleMemoryRate - targets.maxStaleRate) / Math.max(0.01, 1 - targets.maxStaleRate));
    adj.push({
      lever: "conflictRisk",
      delta: +round3(STEP * (0.5 + severity)),
      reason: `stale_memory_rate ${metrics.staleMemoryRate} > ${targets.maxStaleRate}`,
    });
  }

  if (!metrics.decisionConsistency) {
    adj.push({
      lever: "conflictRisk",
      delta: +round3(STEP),
      reason: "decision_consistency=false: decisione obsoleta inclusa",
    });
  }

  if (metrics.contextUtility < targets.minUtility) {
    adj.push({
      lever: "relevance",
      delta: +round3(STEP),
      reason: `context_utility ${metrics.contextUtility} < ${targets.minUtility}`,
    });
    adj.push({
      lever: "tokenCost",
      delta: -round3(STEP * 0.5),
      reason: `context_utility basso: riduci penalita' di costo`,
    });
  }

  if (metrics.evidenceCoverage < targets.minEvidenceCoverage) {
    adj.push({
      lever: "thresholdHigh",
      delta: -round3(THRESH_STEP),
      reason: `evidence_coverage ${metrics.evidenceCoverage} < ${targets.minEvidenceCoverage}`,
    });
  } else if (metrics.evidenceCoverage > targets.maxEvidenceCoverage && metrics.contextUtility < targets.minUtility) {
    adj.push({
      lever: "thresholdHigh",
      delta: +round3(THRESH_STEP),
      reason: `evidence_coverage ${metrics.evidenceCoverage} > ${targets.maxEvidenceCoverage} con utility bassa`,
    });
  }

  return adj;
}


export function applyAdjustments(config: TuneConfig, adjustments: readonly TuneAdjustment[]): TuneConfig {
  const weightDelta: Partial<Record<keyof ScoreWeights, number>> = {};
  let highDelta = 0;
  let midDelta = 0;
  for (const a of adjustments) {
    if (a.lever === "thresholdHigh") highDelta += a.delta;
    else if (a.lever === "thresholdMid") midDelta += a.delta;
    else weightDelta[a.lever] = (weightDelta[a.lever] ?? 0) + a.delta;
  }

  const weights: ScoreWeights = {
    relevance: tuneWeight("relevance", config.weights.relevance, weightDelta.relevance),
    dependency: tuneWeight("dependency", config.weights.dependency, weightDelta.dependency),
    trust: tuneWeight("trust", config.weights.trust, weightDelta.trust),
    freshness: tuneWeight("freshness", config.weights.freshness, weightDelta.freshness),
    novelty: tuneWeight("novelty", config.weights.novelty, weightDelta.novelty),
    conflictRisk: tuneWeight("conflictRisk", config.weights.conflictRisk, weightDelta.conflictRisk),
    tokenCost: tuneWeight("tokenCost", config.weights.tokenCost, weightDelta.tokenCost),
  };

  const high = clamp(round3(config.thresholds.high + highDelta), HIGH_BOUNDS[0], HIGH_BOUNDS[1]);
  const midRaw = clamp(round3(config.thresholds.mid + midDelta), MID_BOUNDS[0], MID_BOUNDS[1]);
  const mid = Math.min(midRaw, round3(high - 0.1));

  return { weights, thresholds: { high, mid } };
}

function tuneWeight(lever: keyof ScoreWeights, current: number, delta: number | undefined): number {
  const [lo, hi] = WEIGHT_BOUNDS[lever];
  return clamp(round3(current + (delta ?? 0)), lo, hi);
}

export function autotuneStep(
  config: TuneConfig,
  metrics: ContextMetrics,
  targets: QualityTargets = DEFAULT_TARGETS,
): { readonly config: TuneConfig; readonly adjustments: readonly TuneAdjustment[] } {
  const adjustments = diagnose(metrics, targets);
  return { config: applyAdjustments(config, adjustments), adjustments };
}


export function qualityScore(metrics: ContextMetrics, targets: QualityTargets = DEFAULT_TARGETS): number {
  const utility = clamp(metrics.contextUtility / Math.max(1, targets.minUtility), 0, 1);

  const staleSlack = Math.max(0.01, targets.maxStaleRate * 3);
  const cleanliness = clamp(1 - metrics.staleMemoryRate / staleSlack, 0, 1);

  const cov = metrics.evidenceCoverage;
  let coverage: number;
  if (cov >= targets.minEvidenceCoverage && cov <= targets.maxEvidenceCoverage) {
    coverage = 1;
  } else if (cov < targets.minEvidenceCoverage) {
    coverage = clamp(cov / Math.max(0.01, targets.minEvidenceCoverage), 0, 1);
  } else {
    coverage = clamp(1 - (cov - targets.maxEvidenceCoverage) / Math.max(0.01, 1 - targets.maxEvidenceCoverage), 0, 1);
  }

  const consistency = metrics.decisionConsistency ? 1 : 0;

  const raw = 0.32 * utility + 0.28 * cleanliness + 0.22 * coverage + 0.18 * consistency;
  return Math.round(raw * 100);
}

export function hasConverged(adjustments: readonly TuneAdjustment[], scoreDelta: number, minDelta = 1): boolean {
  return adjustments.length === 0 || scoreDelta < minDelta;
}


export type CompileMetrics = (config: TuneConfig) => ContextMetrics;

export interface GreedyOptions {
  readonly config?: TuneConfig;
  readonly targets?: QualityTargets;
  readonly maxRounds?: number;
  readonly minGain?: number;
}

export interface GreedyResult {
  readonly bestConfig: TuneConfig;
  readonly bestScore: number;
  readonly initialScore: number;
  readonly rounds: number;
}

export function runFeedbackLoopGreedy(compile: CompileMetrics, opts: GreedyOptions = {}): GreedyResult {
  const targets = opts.targets ?? DEFAULT_TARGETS;
  const maxRounds = opts.maxRounds && opts.maxRounds > 0 ? opts.maxRounds : 8;
  const minGain = typeof opts.minGain === "number" ? opts.minGain : 1;

  let config = opts.config ?? DEFAULT_CONFIG;
  let metrics = compile(config);
  let score = qualityScore(metrics, targets);
  const initialScore = score;
  let bestConfig = config;
  let bestScore = score;
  let rounds = 0;

  for (let round = 0; round < maxRounds; round++) {
    rounds++;
    const step = autotuneStep(config, metrics, targets);
    if (step.adjustments.length === 0) break;
    const nextMetrics = compile(step.config);
    const nextScore = qualityScore(nextMetrics, targets);
    const gain = nextScore - score;
    if (nextScore > bestScore) {
      bestScore = nextScore;
      bestConfig = step.config;
    }
    if (hasConverged(step.adjustments, gain, minGain)) break;
    config = step.config;
    metrics = nextMetrics;
    score = nextScore;
  }

  return { bestConfig, bestScore, initialScore, rounds };
}

export function formatAdjustments(adjustments: readonly TuneAdjustment[]): string {
  if (!adjustments.length) return "@autotune: nessuna correzione (convergenza locale)";
  return adjustments
    .map((a) => `@tune[${a.lever}]: ${a.delta > 0 ? "+" : ""}${a.delta}  [ ${a.reason} ]`)
    .join("\n");
}
