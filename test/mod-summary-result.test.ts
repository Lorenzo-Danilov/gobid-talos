import { test } from "node:test";
import assert from "node:assert/strict";
import { modContextSummary } from "../src/plugins/mod-context-summary.js";
import { validateModResult } from "../src/plugins/mod-results.js";
import type { ToolContext } from "../src/core/types.js";

test("usage summaries reject malformed nested observations and accept native estimates", () => {
  const ctx = { modelContext: { model: "fixture/model", system: "Instructions", messages: [], compaction: { enabled: true, reserveTokens: 100 } } } as unknown as ToolContext;
  const summary = modContextSummary(ctx, 1000, 80, { inputTokens: 200, outputTokens: 10 });
  const validate = (breakdown: unknown) => validateModResult("session.usage", {}, { context: { window: 1000, tokens: 200, breakdown }, rateLimits: [] });
  assert.doesNotThrow(() => validate(summary));
  for (const patch of [
    { categories: [{ ...summary.categories[0], tokens: -1 }] },
    { gridRows: [[{ ...summary.gridRows[0][0], squareFullness: 2 }]] },
    { apiUsage: { ...summary.apiUsage, input_tokens: "private-invalid" } },
    { mcpTools: [{ name: "mcp__fixture__tool", serverName: "fixture", tokens: Infinity, isLoaded: true }] },
    { totalTokens: NaN }, { memoryFiles: ["invented-attribution"] }, { agents: [false] },
  ]) assert.throws(() => validate({ ...summary, ...patch }), /^Error: Risultato session.usage non valido$/);
});
