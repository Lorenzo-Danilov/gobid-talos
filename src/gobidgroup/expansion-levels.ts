import {
  EXPANSION_LEVELS,
  EXPANSION_LABEL,
  isStale,
  type ContextCapsule,
  type ExpansionLevel,
} from "./context-capsule.js";

export function tokensAtLevel(capsule: ContextCapsule, level: ExpansionLevel): number {
  const text = renderCapsule(capsule, level);
  return Math.max(1, Math.ceil(text.length / 4));
}

const UTILITY_FRACTION: Readonly<Record<ExpansionLevel, number>> = {
  0: 0.2,
  1: 0.5,
  2: 0.7,
  3: 0.9,
  4: 1.0,
};

export function utilityAtLevel(capsule: ContextCapsule, level: ExpansionLevel): number {
  let frac = UTILITY_FRACTION[level];
  if (level >= 2 && !capsule.reason && !capsule.proof && !capsule.body) frac = UTILITY_FRACTION[1];
  if (level === 3 && !capsule.proof && !capsule.body) frac = Math.min(frac, UTILITY_FRACTION[2]);
  if (level === 4 && !capsule.body) frac = Math.min(frac, UTILITY_FRACTION[3]);
  return clamp01(capsule.metrics.utility * frac);
}

export interface BestExpansionOptions {
  readonly tokenBudget?: number;
  readonly costWeight?: number;
  readonly staleWeight?: number;
  readonly maxLevel?: ExpansionLevel;
}

export function staleRiskAtLevel(capsule: ContextCapsule, level: ExpansionLevel): number {
  if (!isStale(capsule)) return 0;
  return clamp01(level / 4);
}

export function bestExpansion(capsule: ContextCapsule, opts: BestExpansionOptions = {}): ExpansionLevel {
  const budget = opts.tokenBudget && opts.tokenBudget > 0 ? opts.tokenBudget : 2_000;
  const costWeight = opts.costWeight ?? 1;
  const staleWeight = opts.staleWeight ?? 1;
  const maxLevel = opts.maxLevel ?? 4;

  let bestLevel: ExpansionLevel = 0;
  let bestScore = -Infinity;
  for (const level of EXPANSION_LEVELS) {
    if (level > maxLevel) break;
    const u = utilityAtLevel(capsule, level);
    const cost = (costWeight * tokensAtLevel(capsule, level)) / budget;
    const stale = staleWeight * staleRiskAtLevel(capsule, level);
    const score = u - cost - stale;
    if (score > bestScore + 1e-9) {
      bestScore = score;
      bestLevel = level;
    }
  }
  return bestLevel;
}

export function expansionScore(capsule: ContextCapsule, level: ExpansionLevel, opts: BestExpansionOptions = {}): number {
  const budget = opts.tokenBudget && opts.tokenBudget > 0 ? opts.tokenBudget : 2_000;
  const costWeight = opts.costWeight ?? 1;
  const staleWeight = opts.staleWeight ?? 1;
  return (
    utilityAtLevel(capsule, level) -
    (costWeight * tokensAtLevel(capsule, level)) / budget -
    staleWeight * staleRiskAtLevel(capsule, level)
  );
}


export function renderCapsule(capsule: ContextCapsule, level: ExpansionLevel): string {
  const h = capsule.header;
  switch (level) {
    case 0:
      return `@handle[${h.id}]: ${h.type}/${h.domain} -> recall:${capsule.recall.id ?? h.id}${capsule.recall.query ? ` (${capsule.recall.query})` : ""}`;
    case 1:
      return [
        `[CAPSULE:${h.id}] R1`,
        `domain=${h.domain} type=${h.type} status=${h.status} confidence=${h.confidence}`,
        `summary="${capsule.summary}"`,
      ].join("\n");
    case 2:
      return [
        `[CAPSULE:${h.id}] R2`,
        `domain=${h.domain} type=${h.type} status=${h.status} confidence=${h.confidence}`,
        `summary="${capsule.summary}"`,
        capsule.reason ? `reason="${capsule.reason}"` : "",
      ]
        .filter(Boolean)
        .join("\n");
    case 3:
      return [
        `[EVIDENCE:${h.id}]`,
        `domain=${h.domain}`,
        `type=${h.type}`,
        `summary="${capsule.summary}"`,
        `confidence=${h.confidence}`,
        `supersededBy=${capsule.lineage.supersededBy ?? "null"}`,
        capsule.proof ? `proof="${capsule.proof}"` : capsule.reason ? `reason="${capsule.reason}"` : "",
      ]
        .filter(Boolean)
        .join("\n");
    case 4:
    default:
      return [
        `[EVIDENCE:${h.id}]`,
        `domain=${h.domain}`,
        `type=${h.type}`,
        `summary="${capsule.summary}"`,
        `confidence=${h.confidence}`,
        `supersededBy=${capsule.lineage.supersededBy ?? "null"}`,
        capsule.body ? `body="${oneLine(capsule.body, 600)}"` : capsule.proof ? `proof="${capsule.proof}"` : "",
      ]
        .filter(Boolean)
        .join("\n");
  }
}

export function renderCapsules(capsules: readonly ContextCapsule[]): string {
  return capsules
    .map((c) => renderCapsule(c, c.expansionLevel))
    .filter(Boolean)
    .join("\n\n");
}

export function explainExpansion(capsule: ContextCapsule, opts: BestExpansionOptions = {}): string {
  const level = bestExpansion(capsule, opts);
  return `@expansion[${capsule.header.id}]: R${level} (${EXPANSION_LABEL[level]}) util=${round(utilityAtLevel(capsule, level))} cost=${tokensAtLevel(capsule, level)}tok stale=${round(staleRiskAtLevel(capsule, level))}`;
}

function oneLine(value: string, max: number): string {
  const s = (value ?? "").replace(/\s+/g, " ").trim().replace(/"/g, "'");
  return s.length > max ? s.slice(0, max - 1).trimEnd() + "\u2026" : s;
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
