import {
  qualityScore,
  runFeedbackLoopGreedy,
  DEFAULT_CONFIG,
  DEFAULT_TARGETS,
  WEIGHT_BOUNDS,
  HIGH_BOUNDS,
  MID_BOUNDS,
  type TuneConfig,
  type QualityTargets,
} from "./context-autotuner.js";
import type { ScoreWeights } from "./context-scorer.js";
import type { ContextMetrics } from "./context-metrics.js";

export type CompileWithConfigAsync = (config: TuneConfig) => ContextMetrics | Promise<ContextMetrics>;


export type PatternFamily =
  | "baseline"
  | "greedy"
  | "preset"
  | "perturbation"
  | "restart";

export interface ConfigPattern {
  readonly id: string;
  readonly family: PatternFamily;
  readonly label: string;
  readonly config: TuneConfig;
}

export interface EvaluatedPattern extends ConfigPattern {
  readonly metrics: ContextMetrics;
  readonly score: number;
  readonly delta: number;
  readonly improves: boolean;
}

export interface PatternRanking {
  readonly baselineScore: number;
  readonly ranked: readonly EvaluatedPattern[];
  readonly improvements: readonly EvaluatedPattern[];
  readonly best: EvaluatedPattern;
  readonly greedyScore: number;
  readonly deepGain: number;
  readonly evaluated: number;
}


function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return lo;
  return Math.max(lo, Math.min(hi, v));
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

function sanitize(config: TuneConfig): TuneConfig {
  const w = config.weights;
  const weights: ScoreWeights = {
    relevance: clamp(round3(w.relevance), WEIGHT_BOUNDS.relevance[0], WEIGHT_BOUNDS.relevance[1]),
    dependency: clamp(round3(w.dependency), WEIGHT_BOUNDS.dependency[0], WEIGHT_BOUNDS.dependency[1]),
    trust: clamp(round3(w.trust), WEIGHT_BOUNDS.trust[0], WEIGHT_BOUNDS.trust[1]),
    freshness: clamp(round3(w.freshness), WEIGHT_BOUNDS.freshness[0], WEIGHT_BOUNDS.freshness[1]),
    novelty: clamp(round3(w.novelty), WEIGHT_BOUNDS.novelty[0], WEIGHT_BOUNDS.novelty[1]),
    conflictRisk: clamp(round3(w.conflictRisk), WEIGHT_BOUNDS.conflictRisk[0], WEIGHT_BOUNDS.conflictRisk[1]),
    tokenCost: clamp(round3(w.tokenCost), WEIGHT_BOUNDS.tokenCost[0], WEIGHT_BOUNDS.tokenCost[1]),
  };
  const high = clamp(round3(config.thresholds.high), HIGH_BOUNDS[0], HIGH_BOUNDS[1]);
  const midRaw = clamp(round3(config.thresholds.mid), MID_BOUNDS[0], MID_BOUNDS[1]);
  const mid = Math.min(midRaw, round3(high - 0.1));
  return { weights, thresholds: { high, mid } };
}


function presetPatterns(base: TuneConfig): ConfigPattern[] {
  const mk = (id: string, label: string, patch: Partial<ScoreWeights>, th: Partial<TuneConfig["thresholds"]>): ConfigPattern => ({
    id,
    family: "preset",
    label,
    config: sanitize({
      weights: { ...base.weights, ...patch },
      thresholds: { ...base.thresholds, ...th },
    }),
  });
  return [
    mk("preset-evidence-heavy", "corpo-pesante: piu' evidenza, soglia HIGH bassa",
      { relevance: 1.6, tokenCost: 0.1 }, { high: 0.8 }),
    mk("preset-cost-lean", "costo-pesante: prompt magro, soglia HIGH alta",
      { tokenCost: 0.6, relevance: 1.2 }, { high: 1.5 }),
    mk("preset-conflict-strict", "conflict-pesante: caccia gli obsoleti",
      { conflictRisk: 2.2, trust: 1.0 }, {}),
    mk("preset-dependency-first", "dipendenza-pesante: privilegia il grafo",
      { dependency: 1.4, trust: 1.0, freshness: 0.3 }, {}),
    mk("preset-recency-first", "freschezza-pesante: il recente domina",
      { freshness: 0.9, novelty: 0.8 }, {}),
    mk("preset-balanced-wide", "bilanciato-largo: nessun fattore domina",
      { relevance: 1.3, dependency: 1.0, trust: 0.8, freshness: 0.6, novelty: 0.6, conflictRisk: 1.3, tokenCost: 0.25 },
      { high: 1.0, mid: 0.45 }),
  ];
}


function perturbationPatterns(base: TuneConfig, count: number, seed: number): ConfigPattern[] {
  const rnd = mulberry32(seed);
  const out: ConfigPattern[] = [];
  const jitter = (v: number, span: number) => v + (rnd() - 0.5) * 2 * span;
  for (let i = 0; i < count; i++) {
    const w = base.weights;
    const config = sanitize({
      weights: {
        relevance: jitter(w.relevance, 0.4),
        dependency: jitter(w.dependency, 0.35),
        trust: jitter(w.trust, 0.3),
        freshness: jitter(w.freshness, 0.3),
        novelty: jitter(w.novelty, 0.3),
        conflictRisk: jitter(w.conflictRisk, 0.5),
        tokenCost: jitter(w.tokenCost, 0.2),
      },
      thresholds: {
        high: jitter(base.thresholds.high, 0.25),
        mid: jitter(base.thresholds.mid, 0.15),
      },
    });
    out.push({ id: `perturb-${i + 1}`, family: "perturbation", label: `perturbazione #${i + 1} attorno alla baseline`, config });
  }
  return out;
}


export interface ExploreOptions {
  readonly baseConfig?: TuneConfig;
  readonly targets?: QualityTargets;
  readonly perturbations?: number;
  readonly seed?: number;
  readonly multiStart?: boolean;
  readonly greedyRounds?: number;
}

export function buildPatterns(
  compileSyncForGreedy: (config: TuneConfig) => ContextMetrics,
  opts: ExploreOptions = {},
): ConfigPattern[] {
  const base = sanitize(opts.baseConfig ?? DEFAULT_CONFIG);
  const targets = opts.targets ?? DEFAULT_TARGETS;
  const perturbations = opts.perturbations ?? 8;
  const seed = opts.seed ?? 0x5eed;
  const greedyRounds = opts.greedyRounds ?? 6;

  const patterns: ConfigPattern[] = [];

  patterns.push({ id: "baseline", family: "baseline", label: "config di partenza (riferimento)", config: base });

  const greedy = runFeedbackLoopGreedy(compileSyncForGreedy, { config: base, targets, maxRounds: greedyRounds });
  patterns.push({ id: "greedy", family: "greedy", label: "esito autotuner greedy (single-path)", config: sanitize(greedy.bestConfig) });

  const presets = presetPatterns(base);
  patterns.push(...presets);

  patterns.push(...perturbationPatterns(base, perturbations, seed));

  if (opts.multiStart !== false) {
    for (const p of presets) {
      const r = runFeedbackLoopGreedy(compileSyncForGreedy, { config: p.config, targets, maxRounds: greedyRounds });
      patterns.push({
        id: `restart-${p.id}`,
        family: "restart",
        label: `greedy ripartito da ${p.label}`,
        config: sanitize(r.bestConfig),
      });
    }
  }

  return dedupeByConfig(patterns);
}

function dedupeByConfig(list: readonly ConfigPattern[]): ConfigPattern[] {
  const seen = new Set<string>();
  const out: ConfigPattern[] = [];
  for (const p of list) {
    const keep = p.family === "baseline" || p.family === "greedy";
    const key = configKey(p.config);
    if (!keep && seen.has(key)) continue;
    seen.add(key);
    out.push(p);
  }
  return out;
}

function configKey(c: TuneConfig): string {
  const w = c.weights;
  return [w.relevance, w.dependency, w.trust, w.freshness, w.novelty, w.conflictRisk, w.tokenCost, c.thresholds.high, c.thresholds.mid]
    .map((n) => n.toFixed(3))
    .join("|");
}


export async function exploreContextPatterns(
  compile: CompileWithConfigAsync,
  opts: ExploreOptions & { readonly compileSyncForGreedy?: (config: TuneConfig) => ContextMetrics } = {},
): Promise<PatternRanking> {
  const targets = opts.targets ?? DEFAULT_TARGETS;
  const syncCompile = opts.compileSyncForGreedy ?? ((config: TuneConfig) => {
    const r = compile(config);
    if (r instanceof Promise) {
      throw new Error("exploreContextPatterns: compile asincrona richiede compileSyncForGreedy per i punti greedy/restart");
    }
    return r;
  });

  const patterns = buildPatterns(syncCompile, opts);

  const evaluated: EvaluatedPattern[] = await Promise.all(
    patterns.map(async (p) => {
      const metrics = await compile(p.config);
      const score = qualityScore(metrics, targets);
      return { ...p, metrics, score, delta: 0, improves: false } as EvaluatedPattern;
    }),
  );

  const baselinePat = evaluated.find((e) => e.id === "baseline");
  const baselineScore = baselinePat ? baselinePat.score : Math.max(0, ...evaluated.map((e) => e.score));

  const withDelta: EvaluatedPattern[] = evaluated.map((e) => {
    const delta = e.score - baselineScore;
    return { ...e, delta, improves: delta > 0 };
  });

  const ranked = [...withDelta].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.delta !== a.delta) return b.delta - a.delta;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  const improvements = ranked.filter((e) => e.improves);
  const greedyPat = ranked.find((e) => e.family === "greedy");
  const greedyScore = greedyPat ? greedyPat.score : baselineScore;
  const best = ranked[0]!;
  const deepGain = best.score - greedyScore;

  return {
    baselineScore,
    ranked,
    improvements,
    best,
    greedyScore,
    deepGain,
    evaluated: ranked.length,
  };
}


export function formatPatternRanking(r: PatternRanking, opts?: { readonly top?: number }): string {
  const top = opts?.top ?? r.ranked.length;
  const lines: string[] = [
    "[CONTEXT_PATTERN_EXPLORER]",
    `@esplorazione: pattern_valutati=${r.evaluated} (in parallelo)`,
    `@baseline: score=${r.baselineScore}`,
    `@greedy: score=${r.greedyScore} (single-path, stato dell'arte)`,
    `@deep: best=${r.best.score} via ${r.best.family}:${r.best.id}  deep_gain_su_greedy=${r.deepGain >= 0 ? "+" : ""}${r.deepGain}`,
    `@migliorie: ${r.improvements.length} pattern migliorano la baseline`,
    "--- classifica (score desc) ---",
  ];
  r.ranked.slice(0, top).forEach((e, i) => {
    const tag = e.delta > 0 ? `+${e.delta}` : `${e.delta}`;
    lines.push(`@rank[${i + 1}] ${e.family}:${e.id}  score=${e.score} (delta ${tag})  [ ${e.label} ]`);
  });
  lines.push("OUTPUT: adotta best.config come pesi/soglie; la lista classifica le migliorie alternative.");
  return lines.join("\n");
}

export function patternRankingSummary(r: PatternRanking): string {
  return `deep-explore: ${r.evaluated} pattern, ${r.improvements.length} migliorie, best ${r.best.family}:${r.best.id} score=${r.best.score} (deep_gain ${r.deepGain >= 0 ? "+" : ""}${r.deepGain} su greedy)`;
}
