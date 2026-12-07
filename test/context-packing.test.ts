import { test } from "node:test";
import assert from "node:assert/strict";
import { packRendered, joinBlocks, renderEvidence } from "../src/gobidgroup/context-pack-render.js";
import { estimateTokens } from "../src/gobidgroup/budget-allocator.js";
import { selectWithMarket, type MarketSelectionInput } from "../src/gobidgroup/context-market-selection.js";
import { normalizeCandidate } from "../src/gobidgroup/context-candidate.js";
import { scoreCandidate } from "../src/gobidgroup/context-scorer.js";
import { capsuleFromCandidate, withExpansion, type ContextCapsule, type ExpansionLevel } from "../src/gobidgroup/context-capsule.js";
import { renderCapsules, tokensAtLevel } from "../src/gobidgroup/expansion-levels.js";
import { runTokenMarket, type MarketAllocation } from "../src/gobidgroup/token-market.js";

function referencePack(items: readonly string[], budget: number, envelope: { before?: string; after?: string }) {
  const included: string[] = [];
  const excluded: string[] = [];
  let text = "";
  for (const item of items) {
    const block = item.trim();
    const next = joinBlocks(envelope.before ?? "", ...included, block, envelope.after ?? "");
    if (block && estimateTokens(next) <= budget) {
      included.push(item);
      text = next;
    } else excluded.push(item);
  }
  return { text, included, excluded };
}

test("packing: exact legacy text and atomic selection at every budget boundary", () => {
  const items = ["", " ", " a ", "\nsecond\nline\n", "界".repeat(9), "\ud83d\ude00".repeat(5), "large".repeat(100), "end"];
  for (const before of [undefined, "", " \n", " [HEADER]\n"]) {
    for (const after of [undefined, "", " \n", "\n[END] "]) {
      for (const budget of [-1, 0, 0.5, ...Array.from({ length: 160 }, (_, i) => i + 1), Infinity, NaN]) {
        assert.deepEqual(packRendered(items, (item) => item, budget, { before, after }), referencePack(items, budget, { before, after }));
      }
    }
  }
});

test("packing: renders each candidate once and preserves complete evidence", () => {
  const items = Array.from({ length: 1_000 }, (_, i) => normalizeCandidate({ id: `E${i}`, kind: "note", body: "body ".repeat(i % 20) }));
  let calls = 0;
  const result = packRendered(items, (item) => { calls++; return renderEvidence(item); }, 10_000, { before: "BEGIN", after: "END" });
  assert.equal(calls, items.length);
  assert.ok(estimateTokens(result.text) <= 10_000);
  assert.equal(result.included.length + result.excluded.length, items.length);
  assert.equal(result.text, joinBlocks("BEGIN", ...result.included.map(renderEvidence), "END"));
});

function referenceMarket(input: MarketSelectionInput) {
  const eligible = input.scored.filter((score) => score.tier !== "low");
  const maxScore = eligible.reduce((max, score) => Math.max(max, score.score), 0);
  const capsules = eligible.map((score) => capsuleFromCandidate(score.candidate, {
    now: input.now, ...(maxScore > 0 ? { utility: Math.max(0, score.score) / maxScore } : {}),
  }));
  const proposed = runTokenMarket(capsules, {
    tokenBudget: Math.max(0, input.evidenceBudget) + Math.max(0, input.memoryBudget),
    ...((input.retrievalScores?.size || input.lexScores?.size) ? { relevance: input.retrievalScores ?? input.lexScores } : {}),
    novelty: new Map(eligible.map((score) => [score.candidate.id, score.factors.novelty])),
  });
  const evidence: ContextCapsule[] = [];
  const memory: ContextCapsule[] = [];
  const admitted: MarketAllocation[] = [];
  const dropped: MarketAllocation[] = [...proposed.dropped];
  for (const allocation of proposed.admitted) {
    if (allocation.level === "drop") continue;
    let placed = false;
    for (let level = allocation.level; level >= 0; level--) {
      const expansion = level as ExpansionLevel;
      const capsule = withExpansion(allocation.capsule, expansion);
      const zone = level >= 3 ? evidence : memory;
      const budget = level >= 3 ? input.evidenceBudget : input.memoryBudget;
      if (estimateTokens(renderCapsules([...zone, capsule])) > budget) continue;
      zone.push(capsule);
      admitted.push({ ...allocation, capsule, level: expansion, tokensUsed: tokensAtLevel(capsule, expansion) });
      placed = true;
      break;
    }
    if (!placed) dropped.push({ ...allocation, level: "drop", tokensUsed: 0 });
  }
  return { evidence, memory, market: {
    admitted, dropped, tokenBudget: proposed.tokenBudget,
    tokensUsed: estimateTokens(renderCapsules(evidence)) + estimateTokens(renderCapsules(memory)),
  } };
}

test("market: same levels, receipts and text as full rendering, including fallback between zones", () => {
  const now = 1_700_000_000_000;
  const scored = Array.from({ length: 18 }, (_, i) => scoreCandidate(normalizeCandidate({
    id: `E${i}`, kind: i % 3 === 0 ? "decision" : "note", domain: "notes",
    summary: `parser ${i} 界`, body: "Verified parser result. ".repeat(i * 5),
    trust: "high", createdAt: now,
  }), { query: "parser", now, tokenBudget: 5_000, thresholds: { high: 0.2, mid: 0.01 } }));
  for (const evidenceBudget of [0, 1, 73, 199, 500, 2_000]) {
    for (const memoryBudget of [0, 1, 63, 201, 500, 2_000]) {
      const input = { scored, now, evidenceBudget, memoryBudget };
      assert.deepEqual(selectWithMarket(input), referenceMarket(input));
    }
  }
});
