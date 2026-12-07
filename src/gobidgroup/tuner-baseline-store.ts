import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type { ScoreWeights, TierThresholds } from "./context-scorer.js";
import { DEFAULT_WEIGHTS, DEFAULT_THRESHOLDS } from "./context-scorer.js";
import { DEFAULT_CONFIG, type TuneConfig } from "./context-autotuner.js";
import { withLockSync } from "./file-lock.js";


export const TUNER_BASELINE_SCHEMA_VERSION = 1 as const;

export const DEFAULT_BASELINE_SCOPE = "global";

export interface TunerBaseline {
  readonly version: 1;
  readonly scope: string;
  readonly config: TuneConfig;
  readonly bestScore: number;
  readonly lastScore: number;
  readonly observations: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface BaselineObservation {
  readonly config: TuneConfig;
  readonly score: number;
  readonly initialScore?: number;
}


const WEIGHT_BOUNDS: Readonly<Record<keyof ScoreWeights, readonly [number, number]>> = {
  relevance: [0.5, 2.0],
  dependency: [0.3, 1.5],
  trust: [0.2, 1.2],
  freshness: [0.1, 1.0],
  novelty: [0.1, 1.0],
  conflictRisk: [0.5, 2.5],
  tokenCost: [0.05, 0.8],
};
const HIGH_BOUNDS: readonly [number, number] = [0.6, 1.8];
const MID_BOUNDS: readonly [number, number] = [0.2, 0.9];

const ALPHA_MIN = 0.1;
const ALPHA_MAX = 0.5;

function clamp(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return lo;
  return Math.max(lo, Math.min(hi, v));
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

function nowIso(): string {
  return new Date().toISOString();
}


export function learningRate(observations: number, gain: number): number {
  const gainFactor = clamp(gain / 20, 0, 1);
  const ageFactor = 1 / (1 + Math.max(0, observations));
  const alpha = ALPHA_MIN + (ALPHA_MAX - ALPHA_MIN) * gainFactor * Math.max(ageFactor, 0.2);
  return clamp(alpha, ALPHA_MIN, ALPHA_MAX);
}

function emaValue(base: number, obs: number, alpha: number, lo: number, hi: number): number {
  return clamp(round3(base * (1 - alpha) + obs * alpha), lo, hi);
}

export function blendConfig(base: TuneConfig, obs: TuneConfig, alpha: number): TuneConfig {
  const w = (k: keyof ScoreWeights): number =>
    emaValue(base.weights[k], obs.weights[k], alpha, WEIGHT_BOUNDS[k][0], WEIGHT_BOUNDS[k][1]);

  const weights: ScoreWeights = {
    relevance: w("relevance"),
    dependency: w("dependency"),
    trust: w("trust"),
    freshness: w("freshness"),
    novelty: w("novelty"),
    conflictRisk: w("conflictRisk"),
    tokenCost: w("tokenCost"),
  };

  const high = emaValue(base.thresholds.high, obs.thresholds.high, alpha, HIGH_BOUNDS[0], HIGH_BOUNDS[1]);
  const midRaw = emaValue(base.thresholds.mid, obs.thresholds.mid, alpha, MID_BOUNDS[0], MID_BOUNDS[1]);
  const mid = Math.min(midRaw, round3(high - 0.1));

  return { weights, thresholds: { high, mid } };
}

export function mergeObservation(
  baseline: TunerBaseline,
  obs: BaselineObservation,
  opts?: { readonly now?: string },
): TunerBaseline {
  const ts = opts?.now ?? nowIso();
  const improving = obs.score >= baseline.lastScore;

  if (!improving) {
    return {
      ...baseline,
      lastScore: obs.score,
      bestScore: Math.max(baseline.bestScore, obs.score),
      observations: baseline.observations + 1,
      updatedAt: ts,
    };
  }

  const gain = obs.score - (obs.initialScore ?? baseline.lastScore);
  const alpha = learningRate(baseline.observations, Math.max(0, gain));
  const config = blendConfig(baseline.config, obs.config, alpha);

  return {
    version: TUNER_BASELINE_SCHEMA_VERSION,
    scope: baseline.scope,
    config,
    bestScore: Math.max(baseline.bestScore, obs.score),
    lastScore: obs.score,
    observations: baseline.observations + 1,
    createdAt: baseline.createdAt,
    updatedAt: ts,
  };
}


export const MIN_PRIOR_OBSERVATIONS = 3;
export const MIN_PRIOR_SCORE = 1;

const MAX_PRIOR_FILES = 64;

function priorWeight(b: TunerBaseline): number {
  return b.observations * (b.bestScore / 100);
}

export function blendPrior(baselines: readonly TunerBaseline[]): TuneConfig | null {
  const mature = baselines
    .filter((b) => b.observations >= MIN_PRIOR_OBSERVATIONS && b.bestScore >= MIN_PRIOR_SCORE)
    .slice()
    .sort((a, b) => (a.scope < b.scope ? -1 : a.scope > b.scope ? 1 : 0));
  if (!mature.length) return null;

  const total = mature.reduce((sum, b) => sum + priorWeight(b), 0);
  if (!(total > 0)) return null;

  const mean = (pick: (b: TunerBaseline) => number): number =>
    mature.reduce((sum, b) => sum + pick(b) * priorWeight(b), 0) / total;

  const w = (k: keyof ScoreWeights): number =>
    clamp(round3(mean((b) => b.config.weights[k])), WEIGHT_BOUNDS[k][0], WEIGHT_BOUNDS[k][1]);

  const high = clamp(round3(mean((b) => b.config.thresholds.high)), HIGH_BOUNDS[0], HIGH_BOUNDS[1]);
  const midRaw = clamp(round3(mean((b) => b.config.thresholds.mid)), MID_BOUNDS[0], MID_BOUNDS[1]);

  return {
    weights: {
      relevance: w("relevance"),
      dependency: w("dependency"),
      trust: w("trust"),
      freshness: w("freshness"),
      novelty: w("novelty"),
      conflictRisk: w("conflictRisk"),
      tokenCost: w("tokenCost"),
    },
    thresholds: { high, mid: Math.min(midRaw, round3(high - 0.1)) },
  };
}

export function initialBaseline(scope: string, opts?: { readonly now?: string }): TunerBaseline {
  const ts = opts?.now ?? nowIso();
  return {
    version: TUNER_BASELINE_SCHEMA_VERSION,
    scope: scope.trim() || DEFAULT_BASELINE_SCOPE,
    config: DEFAULT_CONFIG,
    bestScore: 0,
    lastScore: 0,
    observations: 0,
    createdAt: ts,
    updatedAt: ts,
  };
}


function num(v: unknown, fallback: number): number {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : fallback;
}

function parseWeights(raw: unknown): ScoreWeights {
  const o = (raw ?? {}) as Record<string, unknown>;
  const w = (k: keyof ScoreWeights): number =>
    clamp(round3(num(o[k], DEFAULT_WEIGHTS[k])), WEIGHT_BOUNDS[k][0], WEIGHT_BOUNDS[k][1]);
  return {
    relevance: w("relevance"),
    dependency: w("dependency"),
    trust: w("trust"),
    freshness: w("freshness"),
    novelty: w("novelty"),
    conflictRisk: w("conflictRisk"),
    tokenCost: w("tokenCost"),
  };
}

function parseThresholds(raw: unknown): TierThresholds {
  const o = (raw ?? {}) as Record<string, unknown>;
  const high = clamp(round3(num(o["high"], DEFAULT_THRESHOLDS.high)), HIGH_BOUNDS[0], HIGH_BOUNDS[1]);
  const midRaw = clamp(round3(num(o["mid"], DEFAULT_THRESHOLDS.mid)), MID_BOUNDS[0], MID_BOUNDS[1]);
  const mid = Math.min(midRaw, round3(high - 0.1));
  return { high, mid };
}

export function parseBaseline(raw: unknown, scopeFallback: string, opts?: { readonly now?: string }): TunerBaseline {
  const o = (raw ?? {}) as Record<string, unknown>;
  const ts = opts?.now ?? nowIso();
  const scope = (typeof o["scope"] === "string" && o["scope"].trim()) || scopeFallback || DEFAULT_BASELINE_SCOPE;
  return {
    version: TUNER_BASELINE_SCHEMA_VERSION,
    scope,
    config: { weights: parseWeights((o["config"] as Record<string, unknown>)?.["weights"]), thresholds: parseThresholds((o["config"] as Record<string, unknown>)?.["thresholds"]) },
    bestScore: clamp(num(o["bestScore"], 0), 0, 100),
    lastScore: clamp(num(o["lastScore"], 0), 0, 100),
    observations: Math.max(0, Math.floor(num(o["observations"], 0))),
    createdAt: (typeof o["createdAt"] === "string" && o["createdAt"]) || ts,
    updatedAt: (typeof o["updatedAt"] === "string" && o["updatedAt"]) || ts,
  };
}

export function baselineToJSON(b: TunerBaseline): Record<string, unknown> {
  return {
    version: b.version,
    scope: b.scope,
    config: {
      weights: {
        relevance: b.config.weights.relevance,
        dependency: b.config.weights.dependency,
        trust: b.config.weights.trust,
        freshness: b.config.weights.freshness,
        novelty: b.config.weights.novelty,
        conflictRisk: b.config.weights.conflictRisk,
        tokenCost: b.config.weights.tokenCost,
      },
      thresholds: { high: b.config.thresholds.high, mid: b.config.thresholds.mid },
    },
    bestScore: b.bestScore,
    lastScore: b.lastScore,
    observations: b.observations,
    createdAt: b.createdAt,
    updatedAt: b.updatedAt,
  };
}

export function formatBaseline(b: TunerBaseline): string {
  return [
    `[TUNER_BASELINE:${b.scope}]`,
    `@appreso: obs=${b.observations}, best=${b.bestScore}, last=${b.lastScore}`,
    `@pesi: rel=${b.config.weights.relevance} dep=${b.config.weights.dependency} trust=${b.config.weights.trust} fresh=${b.config.weights.freshness} nov=${b.config.weights.novelty} conf=${b.config.weights.conflictRisk} cost=${b.config.weights.tokenCost}`,
    `@soglie: high=${b.config.thresholds.high} mid=${b.config.thresholds.mid}`,
    "OUTPUT: usa config come punto di partenza dell'anello (apprendimento cumulativo).",
  ].join("\n");
}


export class TunerBaselineStore {
  private baselines: Record<string, TunerBaseline> = {};
  private priorCache: TuneConfig | null | undefined;

  private constructor(private readonly file: string, private readonly dir: string) {}

  static open(dir: string, storeId: string): TunerBaselineStore {
    const store = new TunerBaselineStore(join(dir, `${storeId}.tuner.json`), dir);
    store.baselines = readBaselineFile(store.file);
    return store;
  }

  get(scope: string = DEFAULT_BASELINE_SCOPE): TunerBaseline {
    const key = (scope || DEFAULT_BASELINE_SCOPE).trim() || DEFAULT_BASELINE_SCOPE;
    return this.baselines[key] ?? this.freshBaseline(key);
  }

  private freshBaseline(scope: string, opts?: { readonly now?: string }): TunerBaseline {
    const base = initialBaseline(scope, opts);
    const prior = this.prior();
    return prior ? { ...base, config: prior } : base;
  }

  private prior(): TuneConfig | null {
    if (this.priorCache !== undefined) return this.priorCache;
    this.priorCache = blendPrior(readSiblingBaselines(this.dir, this.file));
    return this.priorCache;
  }

  has(scope: string = DEFAULT_BASELINE_SCOPE): boolean {
    return Boolean(this.baselines[(scope || DEFAULT_BASELINE_SCOPE).trim()]);
  }

  all(): readonly TunerBaseline[] {
    return Object.values(this.baselines);
  }

  startConfig(scope: string = DEFAULT_BASELINE_SCOPE): TuneConfig {
    return this.get(scope).config;
  }

  observe(scope: string, obs: BaselineObservation, opts?: { readonly now?: string }): TunerBaseline {
    const key = (scope || DEFAULT_BASELINE_SCOPE).trim() || DEFAULT_BASELINE_SCOPE;
    return withLockSync(this.file, () => {
      const disk = readBaselineFile(this.file);
      const cur = disk[key] ?? this.baselines[key] ?? this.freshBaseline(key, opts);
      const next = mergeObservation(cur, obs, opts);
      this.baselines = { ...disk, [key]: next };
      this.persistUnlocked();
      return next;
    });
  }

  private persistUnlocked(): void {
    mkdirSync(dirname(this.file), { recursive: true });
    const ordered: Record<string, unknown> = {};
    for (const [scope, b] of Object.entries(this.baselines)) {
      ordered[scope] = baselineToJSON(b);
    }
    const temp = `${this.file}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(temp, JSON.stringify(ordered, null, 2) + "\n", "utf8");
    try {
      renameSync(temp, this.file);
    } catch {
      rmSync(this.file, { force: true });
      renameSync(temp, this.file);
    }
  }
}

function readSiblingBaselines(dir: string, ownFile: string): readonly TunerBaseline[] {
  let names: readonly string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  const own = basename(ownFile);
  const candidates = names.filter((name) => name.endsWith(".tuner.json") && name !== own);
  const ordered = candidates
    .map((name) => {
      const full = join(dir, name);
      let mtime = 0;
      try {
        mtime = statSync(full).mtimeMs;
      } catch {
        mtime = 0;
      }
      return { full, mtime };
    })
    .sort((a, b) => b.mtime - a.mtime)
    .slice(0, MAX_PRIOR_FILES);

  const out: TunerBaseline[] = [];
  for (const { full } of ordered) {
    for (const baseline of Object.values(readBaselineFile(full))) out.push(baseline);
  }
  return out;
}

function readBaselineFile(file: string): Record<string, TunerBaseline> {
  if (!existsSync(file)) return {};
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
    const out: Record<string, TunerBaseline> = {};
    for (const [scope, value] of Object.entries(raw ?? {})) {
      const parsed = parseBaseline(value, scope);
      out[parsed.scope] = parsed;
    }
    return out;
  } catch {
    return {};
  }
}
