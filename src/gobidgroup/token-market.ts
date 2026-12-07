import {
  bestExpansion,
  tokensAtLevel,
  utilityAtLevel,
  type BestExpansionOptions,
} from "./expansion-levels.js";
import {
  isStale,
  withExpansion,
  confidenceWeightOf,
  type ContextCapsule,
  type ExpansionLevel,
} from "./context-capsule.js";

export interface CapsuleBid {
  readonly id: string;
  readonly relevance: number;
  readonly dependency: number;
  readonly riskReduction: number;
  readonly novelty: number;
  readonly trust: number;
  readonly tokenCost: number;
  readonly bid: number;
  readonly desiredLevel: ExpansionLevel;
}

export interface MarketContext {
  readonly relevance?: ReadonlyMap<string, number>;
  readonly novelty?: ReadonlyMap<string, number>;
  readonly tokenBudget: number;
  readonly expansion?: BestExpansionOptions;
}

function marginalValue(c: ContextCapsule, relevance: number, novelty: number): {
  relevance: number;
  dependency: number;
  riskReduction: number;
  novelty: number;
  trust: number;
  total: number;
} {
  const trust = confidenceWeightOf(c.header.confidence);
  const dependency = c.metrics.utility >= 0.7 ? 1 : c.metrics.utility >= 0.5 ? 0.5 : 0;
  let riskReduction = 0;
  if (c.header.type === "decision" && c.header.status === "active") riskReduction += 0.6;
  if (c.metrics.utility >= 0.7) riskReduction += 0.3;
  if (isStale(c)) riskReduction -= 0.8;
  riskReduction = clampSigned(riskReduction);
  const rel = clamp01(relevance);
  const nov = clamp01(novelty);
  const total = rel + dependency + Math.max(0, riskReduction) + nov + trust;
  return { relevance: rel, dependency, riskReduction, novelty: nov, trust, total };
}

export function computeBid(c: ContextCapsule, ctx: MarketContext): CapsuleBid {
  const relevance = ctx.relevance?.get(c.header.id) ?? 0;
  const novelty = ctx.novelty?.get(c.header.id) ?? 1;
  const mv = marginalValue(c, relevance, novelty);
  const desiredLevel = bestExpansion(c, { tokenBudget: ctx.tokenBudget, ...ctx.expansion });
  const tokenCost = Math.max(1, tokensAtLevel(c, desiredLevel));
  const bid = mv.total / tokenCost;
  return {
    id: c.header.id,
    relevance: mv.relevance,
    dependency: mv.dependency,
    riskReduction: mv.riskReduction,
    novelty: mv.novelty,
    trust: mv.trust,
    tokenCost,
    bid,
    desiredLevel,
  };
}

export interface MarketAllocation {
  readonly capsule: ContextCapsule;
  readonly bid: CapsuleBid;
  readonly level: ExpansionLevel | "drop";
  readonly tokensUsed: number;
}

export interface MarketResult {
  readonly admitted: readonly MarketAllocation[];
  readonly dropped: readonly MarketAllocation[];
  readonly tokensUsed: number;
  readonly tokenBudget: number;
}

export function runTokenMarket(
  capsules: readonly ContextCapsule[],
  ctx: MarketContext,
): MarketResult {
  const bids = capsules.map((c) => ({ capsule: c, bid: computeBid(c, ctx) }));
  bids.sort((a, b) => b.bid.bid - a.bid.bid || a.bid.id.localeCompare(b.bid.id));

  const admitted: MarketAllocation[] = [];
  const dropped: MarketAllocation[] = [];
  let used = 0;
  const budget = Math.max(0, ctx.tokenBudget);

  for (const { capsule, bid } of bids) {
    let placed = false;
    for (let lvl = bid.desiredLevel; lvl >= 0; lvl--) {
      const level = lvl as ExpansionLevel;
      const tokens = tokensAtLevel(capsule, level);
      if (used + tokens <= budget) {
        admitted.push({
          capsule: withExpansion(capsule, level),
          bid,
          level,
          tokensUsed: tokens,
        });
        used += tokens;
        placed = true;
        break;
      }
    }
    if (!placed) {
      dropped.push({ capsule, bid, level: "drop", tokensUsed: 0 });
    }
  }

  return { admitted, dropped, tokensUsed: used, tokenBudget: budget };
}


export interface ZonePricingInput {
  readonly congestion: number;
  readonly stalePenalty: number;
  readonly missionNeed: number;
}

export function zonePrice(input: ZonePricingInput): number {
  const p = clamp01(input.congestion) + clamp01(input.stalePenalty) - clamp01(input.missionNeed);
  return Math.max(0, round(p));
}

export function formatMarketResult(r: MarketResult, opts?: { readonly top?: number }): string {
  const top = opts?.top ?? r.admitted.length;
  const lines: string[] = [
    "[TOKEN_MARKET]",
    `@asta: budget=${r.tokenBudget}tok, usati=${r.tokensUsed}tok, ammesse=${r.admitted.length}, drop=${r.dropped.length}`,
    "--- ammesse (bid desc) ---",
  ];
  r.admitted.slice(0, top).forEach((a) => {
    lines.push(`@adm[${a.bid.id}]: R${a.level} bid=${round(a.bid.bid)} (${a.tokensUsed}tok)`);
  });
  if (r.dropped.length) {
    lines.push("--- drop ---");
    r.dropped.forEach((d) => lines.push(`@drop[${d.bid.id}]: bid=${round(d.bid.bid)} (no budget)`));
  }
  lines.push("OUTPUT: i token vanno alle capsule con piu' valore per token.");
  return lines.join("\n");
}

function clamp01(v: number): number {
  if (Number.isNaN(v)) return 0;
  if (v < 0) return 0;
  if (v > 1) return 1;
  return v;
}

function clampSigned(v: number): number {
  if (Number.isNaN(v)) return 0;
  if (v < -1) return -1;
  if (v > 1) return 1;
  return v;
}

function round(v: number): number {
  return Math.round(v * 1000) / 1000;
}
