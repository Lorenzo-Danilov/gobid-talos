import type { EvaluatedPattern } from "./context-pattern-explorer.js";
import type { ContextMetrics } from "./context-metrics.js";

export type PatternMode = "fast" | "safe" | "deep" | "cheap" | "creative" | "surgical";

export const PATTERN_MODES: readonly PatternMode[] = [
  "fast",
  "safe",
  "deep",
  "cheap",
  "creative",
  "surgical",
];

export interface ParetoMetrics {
  readonly quality: number;
  readonly tokenEconomy: number;
  readonly cleanliness: number;
  readonly evidenceCoverage: number;
  readonly decisionConsistency: number;
  readonly novelty: number;
}

export interface ParetoPattern {
  readonly id: string;
  readonly family: string;
  readonly label: string;
  readonly metrics: ParetoMetrics;
  readonly modeFit: Readonly<Record<PatternMode, number>>;
  readonly dominated: boolean;
  readonly dominatedBy: readonly string[];
}

export interface ParetoFront {
  readonly patterns: readonly ParetoPattern[];
  readonly frontier: readonly ParetoPattern[];
  readonly bestByMode: Readonly<Record<PatternMode, string>>;
}

export function toParetoMetrics(m: ContextMetrics, score: number, tokenBudget = 4_000): ParetoMetrics {
  const quality = clamp01(score / 100);
  const tokenEconomy = clamp01(1 - m.counts.packTokens / Math.max(1, tokenBudget));
  const cleanliness = clamp01(1 - m.staleMemoryRate);
  return {
    quality,
    tokenEconomy,
    cleanliness,
    evidenceCoverage: clamp01(m.evidenceCoverage),
    decisionConsistency: m.decisionConsistency ? 1 : 0,
    novelty: clamp01(m.contextUtility / 20),
  };
}

const MODE_WEIGHTS: Readonly<Record<PatternMode, Partial<Record<keyof ParetoMetrics, number>>>> = {
  fast: { tokenEconomy: 0.6, quality: 0.3, novelty: 0.1 },
  safe: { decisionConsistency: 0.4, cleanliness: 0.4, quality: 0.2 },
  deep: { evidenceCoverage: 0.5, quality: 0.3, cleanliness: 0.2 },
  cheap: { tokenEconomy: 0.5, quality: 0.4, cleanliness: 0.1 },
  creative: { novelty: 0.5, quality: 0.3, evidenceCoverage: 0.2 },
  surgical: { evidenceCoverage: 0.35, decisionConsistency: 0.35, cleanliness: 0.3 },
};

export function modeFit(metrics: ParetoMetrics, mode: PatternMode): number {
  const weights = MODE_WEIGHTS[mode];
  let sum = 0;
  for (const key of Object.keys(weights) as (keyof ParetoMetrics)[]) {
    sum += (weights[key] ?? 0) * metrics[key];
  }
  return round(sum);
}

function dominates(a: ParetoMetrics, b: ParetoMetrics): boolean {
  const keys: (keyof ParetoMetrics)[] = [
    "quality",
    "tokenEconomy",
    "cleanliness",
    "evidenceCoverage",
    "decisionConsistency",
    "novelty",
  ];
  let strictlyBetter = false;
  for (const k of keys) {
    if (a[k] < b[k] - 1e-9) return false;
    if (a[k] > b[k] + 1e-9) strictlyBetter = true;
  }
  return strictlyBetter;
}

export interface ParetoOptions {
  readonly tokenBudget?: number;
}

export function buildParetoFront(
  evaluated: readonly EvaluatedPattern[],
  opts: ParetoOptions = {},
): ParetoFront {
  const budget = opts.tokenBudget ?? 4_000;
  const base: ParetoPattern[] = evaluated.map((e) => {
    const metrics = toParetoMetrics(e.metrics, e.score, budget);
    const fit: Record<PatternMode, number> = {
      fast: modeFit(metrics, "fast"),
      safe: modeFit(metrics, "safe"),
      deep: modeFit(metrics, "deep"),
      cheap: modeFit(metrics, "cheap"),
      creative: modeFit(metrics, "creative"),
      surgical: modeFit(metrics, "surgical"),
    };
    return {
      id: e.id,
      family: e.family,
      label: e.label,
      metrics,
      modeFit: fit,
      dominated: false,
      dominatedBy: [],
    };
  });

  const patterns: ParetoPattern[] = base.map((p) => {
    const dominatedBy: string[] = [];
    for (const q of base) {
      if (q.id === p.id) continue;
      if (dominates(q.metrics, p.metrics)) dominatedBy.push(q.id);
    }
    dominatedBy.sort();
    return { ...p, dominated: dominatedBy.length > 0, dominatedBy };
  });

  const frontier = patterns.filter((p) => !p.dominated).sort((a, b) => a.id.localeCompare(b.id));

  const bestByMode = {} as Record<PatternMode, string>;
  for (const mode of PATTERN_MODES) {
    let best = patterns[0];
    for (const p of patterns) {
      if (!best) {
        best = p;
        continue;
      }
      const d = p.modeFit[mode] - best.modeFit[mode];
      if (d > 1e-9 || (Math.abs(d) <= 1e-9 && p.id.localeCompare(best.id) < 0)) best = p;
    }
    bestByMode[mode] = best ? best.id : "";
  }

  return { patterns, frontier, bestByMode };
}

export function formatParetoFront(front: ParetoFront): string {
  const lines: string[] = [
    "[CONTEXT_PARETO]",
    `@frontiera: ${front.frontier.length}/${front.patterns.length} pattern non-dominati`,
    "--- frontiera ---",
  ];
  for (const p of front.frontier) {
    lines.push(
      `@front[${p.id}] ${p.family}: q=${p.metrics.quality} tok=${p.metrics.tokenEconomy} clean=${p.metrics.cleanliness} cov=${p.metrics.evidenceCoverage}`,
    );
  }
  lines.push("--- best per modalita' ---");
  for (const mode of PATTERN_MODES) {
    lines.push(`@mode[${mode}]: ${front.bestByMode[mode]}`);
  }
  lines.push("OUTPUT: scegli il pattern in base alla modalita' del task, non un solo best globale.");
  return lines.join("\n");
}

function clamp01(v: number): number {
  if (Number.isNaN(v)) return 0;
  if (v < 0) return 0;
  if (v > 1) return 1;
  return v;
}

function round(v: number): number {
  return Math.round(v * 1000) / 1000;
}
