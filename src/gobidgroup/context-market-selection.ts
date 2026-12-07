import type { ContextScore } from "./context-candidate.js";
import { capsuleFromCandidate, withExpansion, type ContextCapsule, type ExpansionLevel } from "./context-capsule.js";
import { renderCapsule } from "./expansion-levels.js";
import { runTokenMarket, type MarketAllocation, type MarketResult } from "./token-market.js";

export interface MarketSelectionInput {
  readonly scored: readonly ContextScore[];
  readonly retrievalScores?: ReadonlyMap<string, number>;
  readonly lexScores?: ReadonlyMap<string, number>;
  readonly evidenceBudget: number;
  readonly memoryBudget: number;
  readonly now: number;
}

export interface MarketSelection {
  readonly evidence: readonly ContextCapsule[];
  readonly memory: readonly ContextCapsule[];
  readonly market: MarketResult;
}

export function selectWithMarket(input: MarketSelectionInput): MarketSelection {
  const eligible = input.scored.filter((score) => score.tier !== "low");
  const maxScore = eligible.reduce((max, score) => Math.max(max, score.score), 0);
  const novelty = new Map(eligible.map((score) => [score.candidate.id, score.factors.novelty]));
  const capsules = eligible.map((score) => capsuleFromCandidate(score.candidate, {
    now: input.now,
    ...(maxScore > 0 ? { utility: Math.max(0, score.score) / maxScore } : {}),
  }));
  const proposed = runTokenMarket(capsules, {
    tokenBudget: Math.max(0, input.evidenceBudget) + Math.max(0, input.memoryBudget),
    ...((input.retrievalScores?.size || input.lexScores?.size)
      ? { relevance: input.retrievalScores ?? input.lexScores } : {}),
    novelty,
  });

  const evidence: ContextCapsule[] = [];
  const memory: ContextCapsule[] = [];
  let evidenceChars = 0;
  let memoryChars = 0;
  const admitted: MarketAllocation[] = [];
  const dropped: MarketAllocation[] = [...proposed.dropped];
  for (const allocation of proposed.admitted) {
    if (allocation.level === "drop") continue;
    let placed = false;
    for (let level = allocation.level; level >= 0; level -= 1) {
      const expansion = level as ExpansionLevel;
      const capsule = withExpansion(allocation.capsule, expansion);
      const zone = level >= 3 ? evidence : memory;
      const budget = level >= 3 ? input.evidenceBudget : input.memoryBudget;
      const chars = renderCapsule(capsule, expansion).length;
      const nextChars = (level >= 3 ? evidenceChars : memoryChars) + (zone.length ? 2 : 0) + chars;
      if (Math.ceil(nextChars / 4) > budget) continue;
      zone.push(capsule);
      if (level >= 3) evidenceChars = nextChars;
      else memoryChars = nextChars;
      admitted.push({ ...allocation, capsule, level: expansion, tokensUsed: Math.max(1, Math.ceil(chars / 4)) });
      placed = true;
      break;
    }
    if (!placed) dropped.push({ ...allocation, level: "drop", tokensUsed: 0 });
  }
  return {
    evidence,
    memory,
    market: {
      admitted, dropped, tokenBudget: proposed.tokenBudget,
      tokensUsed: Math.ceil(evidenceChars / 4) + Math.ceil(memoryChars / 4),
    },
  };
}
