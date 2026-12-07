import { test } from "node:test";
import assert from "node:assert/strict";
import { usageWarnings } from "../src/core/usage-warnings.js";
import type { Message } from "../src/core/types.js";

const result = (size: number): Message => ({ role: "tool", content: [{ type: "tool_result", callId: "c", output: "x".repeat(size) }] });

test("segnala effort massimo, risultati di strumenti molto grandi e cache bassa", () => {
  const warnings = usageWarnings({ effort: "max", history: [result(25_000), result(500), result(40_000)], promptTokens: 400_000, cacheReadTokens: 100_000 });
  assert.equal(warnings.length, 3);
  assert.match(warnings[0]!, /Effort max/);
  assert.match(warnings[1]!, /^2 risultati di strumenti molto grandi/);
  assert.match(warnings[2]!, /Solo il 25%/);
});

test("una sessione normale non riceve avvisi", () => {
  assert.deepEqual(usageWarnings({ effort: "medium", history: [result(3_000)], promptTokens: 400_000, cacheReadTokens: 380_000 }), []);
  assert.deepEqual(usageWarnings({ history: [], promptTokens: 50_000, cacheReadTokens: 0 }), []);
});
