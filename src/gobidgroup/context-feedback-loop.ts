import {
  autotuneStep,
  qualityScore,
  hasConverged,
  formatAdjustments,
  DEFAULT_CONFIG,
  DEFAULT_TARGETS,
  type TuneConfig,
  type QualityTargets,
  type TuneAdjustment,
} from "./context-autotuner.js";
import type { ContextMetrics } from "./context-metrics.js";
import { compileContext, type CompileInput, type CompiledContext } from "./context-window-compiler.js";
import { loadContextStoreSnapshot, type ContextStoreSnapshot } from "./context-snapshot.js";
import {
  TunerBaselineStore,
  DEFAULT_BASELINE_SCOPE,
  type TunerBaseline,
} from "./tuner-baseline-store.js";
import {
  exploreContextPatterns,
  type ExploreOptions,
  type PatternRanking,
} from "./context-pattern-explorer.js";

export type CompileWithConfig = (config: TuneConfig) => ContextMetrics;

export interface LoopStep {
  readonly round: number;
  readonly config: TuneConfig;
  readonly metrics: ContextMetrics;
  readonly score: number;
  readonly adjustments: readonly TuneAdjustment[];
}

export interface LoopResult {
  readonly bestConfig: TuneConfig;
  readonly bestScore: number;
  readonly initialScore: number;
  readonly improved: boolean;
  readonly converged: boolean;
  readonly rounds: number;
  readonly trajectory: readonly LoopStep[];
}

export interface LoopOptions {
  readonly config?: TuneConfig;
  readonly targets?: QualityTargets;
  readonly maxRounds?: number;
  readonly minGain?: number;
}

export function runFeedbackLoop(compile: CompileWithConfig, opts: LoopOptions = {}): LoopResult {
  const targets = opts.targets ?? DEFAULT_TARGETS;
  const maxRounds = opts.maxRounds && opts.maxRounds > 0 ? opts.maxRounds : 8;
  const minGain = typeof opts.minGain === "number" ? opts.minGain : 1;

  let config = opts.config ?? DEFAULT_CONFIG;
  const trajectory: LoopStep[] = [];

  let metrics = compile(config);
  let score = qualityScore(metrics, targets);
  const initialScore = score;

  let bestConfig = config;
  let bestScore = score;
  let converged = false;
  let round = 0;

  for (; round < maxRounds; round++) {
    const step = autotuneStep(config, metrics, targets);

    trajectory.push({ round, config, metrics, score, adjustments: step.adjustments });

    if (step.adjustments.length === 0) {
      converged = true;
      break;
    }

    const nextMetrics = compile(step.config);
    const nextScore = qualityScore(nextMetrics, targets);
    const gain = nextScore - score;

    if (nextScore > bestScore) {
      bestScore = nextScore;
      bestConfig = step.config;
    }

    if (hasConverged(step.adjustments, gain, minGain)) {
      converged = true;
      trajectory.push({ round: round + 1, config: step.config, metrics: nextMetrics, score: nextScore, adjustments: [] });
      break;
    }

    config = step.config;
    metrics = nextMetrics;
    score = nextScore;
  }

  return {
    bestConfig,
    bestScore,
    initialScore,
    improved: bestScore > initialScore,
    converged,
    rounds: trajectory.length,
    trajectory,
  };
}


export function runContextFeedbackLoop(
  input: CompileInput,
  opts: LoopOptions = {},
): { readonly loop: LoopResult; readonly compiled: CompiledContext } {
  const now = input.now ?? Date.now();
  const base: CompileInput = { ...input, now, snapshot: snapshotFor(input) };

  const compile: CompileWithConfig = (config) =>
    compileContext({ ...base, weights: config.weights, thresholds: config.thresholds }).metrics;

  const loop = runFeedbackLoop(compile, opts);

  const compiled = compileContext({
    ...base,
    weights: loop.bestConfig.weights,
    thresholds: loop.bestConfig.thresholds,
  });

  return { loop, compiled };
}

function snapshotFor(input: CompileInput): ContextStoreSnapshot {
  return input.snapshot ?? loadContextStoreSnapshot({
    sessionDir: input.sessionDir,
    scopeId: input.scopeId,
    sharedProjectMemory: input.sharedProjectMemory,
    ...(input.planScopeId ? { planScopeId: input.planScopeId } : {}),
    ...(input.projectKey ? { projectKey: input.projectKey } : {}),
  });
}


export interface LearningLoopOptions extends LoopOptions {
  readonly dir: string;
  readonly storeId: string;
  readonly scope?: string;
  readonly persist?: boolean;
}

export function runLearningFeedbackLoop(
  input: CompileInput,
  opts: LearningLoopOptions,
): { readonly loop: LoopResult; readonly compiled: CompiledContext; readonly baseline: TunerBaseline } {
  const scope = (opts.scope || DEFAULT_BASELINE_SCOPE).trim() || DEFAULT_BASELINE_SCOPE;
  const store = TunerBaselineStore.open(opts.dir, opts.storeId);

  const startConfig = store.startConfig(scope);

  const { loop, compiled } = runContextFeedbackLoop(input, { ...opts, config: startConfig });

  let baseline = store.get(scope);
  if (opts.persist !== false) {
    baseline = store.observe(scope, {
      config: loop.bestConfig,
      score: loop.bestScore,
      initialScore: loop.initialScore,
    });
  }

  return { loop, compiled, baseline };
}


export interface DeepSelfImproveOptions extends ExploreOptions {
  readonly dir: string;
  readonly storeId: string;
  readonly scope?: string;
  readonly persist?: boolean;
}

export async function runDeepSelfImprove(
  input: CompileInput,
  opts: DeepSelfImproveOptions,
): Promise<{
  readonly ranking: PatternRanking;
  readonly compiled: CompiledContext;
  readonly baseline: TunerBaseline;
}> {
  const now = input.now ?? Date.now();
  const scope = (opts.scope || DEFAULT_BASELINE_SCOPE).trim() || DEFAULT_BASELINE_SCOPE;
  const store = TunerBaselineStore.open(opts.dir, opts.storeId);

  const startConfig = store.startConfig(scope);

  const base: CompileInput = { ...input, now, snapshot: snapshotFor(input) };
  const compileMetrics = (config: TuneConfig) =>
    compileContext({ ...base, weights: config.weights, thresholds: config.thresholds }).metrics;

  const ranking = await exploreContextPatterns(compileMetrics, {
    ...opts,
    baseConfig: startConfig,
    compileSyncForGreedy: compileMetrics,
  });

  const best = ranking.best.config;
  const compiled = compileContext({ ...base, weights: best.weights, thresholds: best.thresholds });

  let baseline = store.get(scope);
  if (opts.persist !== false) {
    baseline = store.observe(scope, {
      config: best,
      score: ranking.best.score,
      initialScore: ranking.baselineScore,
    });
  }

  return { ranking, compiled, baseline };
}


export function formatLoopResult(result: LoopResult): string {
  const lines: string[] = [
    "[CONTEXT_FEEDBACK_LOOP]",
    `@anello: round=${result.rounds}, converged=${result.converged}`,
    `@qualita: iniziale=${result.initialScore} -> migliore=${result.bestScore} (${result.improved ? "MIGLIORATO" : "stabile"})`,
  ];
  for (const step of result.trajectory) {
    lines.push(`@step[${step.round}]: score=${step.score}, utility=${step.metrics.contextUtility}, stale=${step.metrics.staleMemoryRate}, coverage=${step.metrics.evidenceCoverage}`);
    const adj = formatAdjustments(step.adjustments);
    if (step.adjustments.length) lines.push("  " + adj.split("\n").join("\n  "));
  }
  lines.push("OUTPUT: usa bestConfig come pesi/soglie dello scorer per i prossimi turni.");
  return lines.join("\n");
}
