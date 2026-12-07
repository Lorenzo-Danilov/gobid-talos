import { describe, expect, test } from "bun:test";
import { selectWithMarket } from "../src/gobidgroup/context-window-compiler.js";
import { normalizeCandidate, type ContextCandidate } from "../src/gobidgroup/context-candidate.js";
import type { ContextScore, ContextScoreFactors } from "../src/gobidgroup/context-candidate.js";
import { renderCapsules } from "../src/gobidgroup/expansion-levels.js";
import { estimateTokens } from "../src/gobidgroup/budget-allocator.js";

const NOW = 1_700_000_000_000;

function cand(partial: Partial<ContextCandidate> & { id: string }): ContextCandidate {
  return normalizeCandidate({
    domain: "rooms",
    kind: "room",
    status: "active",
    trust: "high",
    createdAt: NOW - 60_000,
    subject: partial.id,
    summary: `riassunto di ${partial.id}`,
    body: `corpo esteso di ${partial.id} con dettagli utili alla verifica del comportamento`,
    terms: ["alpha", partial.id],
    ...partial,
  });
}

function scoredOf(candidate: ContextCandidate, score: number, tier: "high" | "mid" | "low", novelty = 1): ContextScore {
  const factors: ContextScoreFactors = {
    relevance: Math.min(1, Math.max(0, score)),
    dependency: 0,
    trust: 0.9,
    freshness: 0.8,
    novelty,
    conflictRisk: 0,
    tokenCost: 0.1,
  };
  return { candidate, score, factors, tier };
}

describe("selectWithMarket", () => {
  test("i candidati low restano fuori dal mercato", () => {
    const selection = selectWithMarket({
      scored: [
        scoredOf(cand({ id: "a" }), 0.9, "high"),
        scoredOf(cand({ id: "b" }), 0.1, "low"),
      ],
      evidenceBudget: 500,
      memoryBudget: 300,
      now: NOW,
    });
    const ids = [...selection.evidence, ...selection.memory].map((c) => c.header.id);
    expect(ids).toContain("a");
    expect(ids).not.toContain("b");
  });

  test("capsula forte entra come prova (R3+), non solo come handle", () => {
    const decision = cand({ id: "dec-1", kind: "decision", domain: "decisions" });
    const selection = selectWithMarket({
      scored: [scoredOf(decision, 1, "high")],
      retrievalScores: new Map([["dec-1", 1]]),
      evidenceBudget: 800,
      memoryBudget: 400,
      now: NOW,
    });
    expect(selection.evidence.length).toBe(1);
    expect(selection.evidence[0]!.expansionLevel).toBeGreaterThanOrEqual(3);
  });

  test("capsula STALE viene compressa, mai esposta come corpo", () => {
    const stale = cand({ id: "old-1", status: "superseded", supersededBy: "new-1" });
    const fresh = cand({ id: "new-1" });
    const selection = selectWithMarket({
      scored: [scoredOf(fresh, 0.9, "high"), scoredOf(stale, 0.8, "high")],
      retrievalScores: new Map([["new-1", 0.9], ["old-1", 0.8]]),
      evidenceBudget: 800,
      memoryBudget: 400,
      now: NOW,
    });
    const staleCapsule = [...selection.evidence, ...selection.memory]
      .find((c) => c.header.id === "old-1");
    if (staleCapsule) {
      expect(staleCapsule.expansionLevel).toBeLessThanOrEqual(1);
    }
    const freshCapsule = [...selection.evidence, ...selection.memory]
      .find((c) => c.header.id === "new-1");
    expect(freshCapsule).toBeDefined();
    expect(freshCapsule!.expansionLevel).toBeGreaterThanOrEqual(1);
  });

  test("budget scarso: degrado a livelli piu' bassi invece di esclusione totale", () => {
    const many = Array.from({ length: 8 }, (_, i) =>
      scoredOf(cand({ id: `c${i}`, body: "x".repeat(1200) }), 0.9 - i * 0.05, "high"));
    const selection = selectWithMarket({
      scored: many,
      evidenceBudget: 120,
      memoryBudget: 100,
      now: NOW,
    });
    const admitted = [...selection.evidence, ...selection.memory];
    expect(admitted.length).toBeGreaterThan(0);
    expect(admitted.some((c) => c.expansionLevel <= 1)).toBe(true);
    const evidenceTokens = estimateTokens(renderCapsules(selection.evidence));
    const memoryTokens = estimateTokens(renderCapsules(selection.memory));
    expect(evidenceTokens).toBeLessThanOrEqual(120);
    expect(memoryTokens).toBeLessThanOrEqual(100);
    expect(selection.market.tokensUsed).toBe(evidenceTokens + memoryTokens);
    expect(selection.market.admitted.length).toBe(admitted.length);
  });

  test("prova che non entra in evidence degrada a R2 in memory (non sparisce)", () => {
    const big = cand({ id: "big", kind: "decision", domain: "decisions", body: "y".repeat(2000) });
    const small = cand({ id: "small", kind: "decision", domain: "decisions" });
    const selection = selectWithMarket({
      scored: [scoredOf(small, 1, "high"), scoredOf(big, 0.95, "high")],
      retrievalScores: new Map([["small", 1], ["big", 0.95]]),
      evidenceBudget: 90,
      memoryBudget: 600,
      now: NOW,
    });
    const evidenceIds = selection.evidence.map((c) => c.header.id);
    const memoryIds = selection.memory.map((c) => c.header.id);
    expect([...evidenceIds, ...memoryIds]).toContain("big");
    if (!evidenceIds.includes("big")) {
      const demoted = selection.memory.find((c) => c.header.id === "big");
      expect(demoted!.expansionLevel).toBeLessThanOrEqual(2);
    }
  });

  test("deterministico: stesso input -> stessa selezione", () => {
    const scored = [
      scoredOf(cand({ id: "a" }), 0.9, "high"),
      scoredOf(cand({ id: "b" }), 0.7, "mid"),
      scoredOf(cand({ id: "c" }), 0.6, "mid"),
    ];
    const run = () => selectWithMarket({
      scored, evidenceBudget: 300, memoryBudget: 200, now: NOW,
    });
    const first = run();
    const second = run();
    expect(JSON.stringify(first.evidence.map((c) => [c.header.id, c.expansionLevel])))
      .toBe(JSON.stringify(second.evidence.map((c) => [c.header.id, c.expansionLevel])));
    expect(JSON.stringify(first.memory.map((c) => [c.header.id, c.expansionLevel])))
      .toBe(JSON.stringify(second.memory.map((c) => [c.header.id, c.expansionLevel])));
  });

  test("nessuna zona puo' spendere il budget inutilizzato dell'altra", () => {
    const scored = Array.from({ length: 12 }, (_, i) => scoredOf(cand({ id: `z${i}` }), 1, "high"));
    for (const [evidenceBudget, memoryBudget] of [[0, 50], [50, 0], [1, 1], [80, 30]]) {
      const selection = selectWithMarket({ scored, evidenceBudget: evidenceBudget!, memoryBudget: memoryBudget!, now: NOW });
      expect(estimateTokens(renderCapsules(selection.evidence))).toBeLessThanOrEqual(evidenceBudget!);
      expect(estimateTokens(renderCapsules(selection.memory))).toBeLessThanOrEqual(memoryBudget!);
      expect(selection.market.admitted.length + selection.market.dropped.length).toBe(scored.length);
      for (const allocation of selection.market.admitted) {
        expect(allocation.level).toBe(allocation.capsule.expansionLevel);
      }
    }
  });
});
