import { test } from "node:test";
import assert from "node:assert/strict";
import { resumeCacheWarning } from "../src/tui/resume-cache-warning.js";
import type { SessionUsageRecord } from "../src/core/session-usage.js";

const HOUR = 3_600_000;
const record = (at: number, tokens: number, extra: Partial<SessionUsageRecord> = {}): SessionUsageRecord => ({
  id: String(at), sessionId: "s", providerId: "claude-code", model: "claude-code/m", at,
  usage: { inputTokens: 1000, outputTokens: 10, cacheReadTokens: tokens - 1000, cacheWriteTokens: 0 }, ...extra });

test("avvisa quando una conversazione grande e' ferma oltre la durata della cache", () => {
  const w = resumeCacheWarning([record(0, 50_000), record(1000, 180_000)], "s", {}, 1000 + 3 * HOUR);
  assert.ok(w);
  assert.equal(w.tokens, 180_000);
  assert.equal(w.idleMinutes, 180);
  assert.match(w.text, /180k|\/compact|\/new/);
});

test("nessun avviso entro la durata della cache, sotto soglia o con soglia 0", () => {
  assert.equal(resumeCacheWarning([record(0, 180_000)], "s", {}, 4 * 60_000), undefined);
  assert.ok(resumeCacheWarning([record(0, 180_000)], "s", {}, 30 * 60_000));
  assert.equal(resumeCacheWarning([record(0, 180_000)], "s", { TALOS_CLAUDE_CACHE_TTL: "1h" }, 30 * 60_000), undefined);
  assert.equal(resumeCacheWarning([record(0, 40_000)], "s", {}, 3 * HOUR), undefined);
  assert.equal(resumeCacheWarning([record(0, 180_000)], "s", { TALOS_RESUME_WARN_MIN_TOKENS: "0" }, 3 * HOUR), undefined);
  assert.ok(resumeCacheWarning([record(0, 40_000)], "s", { TALOS_RESUME_WARN_MIN_TOKENS: "30000" }, 3 * HOUR));
});

test("usa la durata riportata dall'API e ignora compattazioni e altre sessioni", () => {
  const short = record(0, 180_000, { usage: { inputTokens: 1000, outputTokens: 1, cacheReadTokens: 179_000, cacheTtlMs: 300_000 } });
  assert.ok(resumeCacheWarning([short], "s", {}, 10 * 60_000));
  const compaction = record(5 * HOUR, 10, { purpose: "compaction" });
  const other = record(5 * HOUR, 500_000, { sessionId: "x" });
  assert.ok(resumeCacheWarning([record(0, 180_000), compaction, other], "s", {}, 5 * HOUR + 1000));
  assert.equal(resumeCacheWarning([record(0, 180_000, { providerId: "openai" })], "s", {}, 5 * HOUR), undefined);
});
