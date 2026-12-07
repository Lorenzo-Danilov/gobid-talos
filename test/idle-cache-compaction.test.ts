import { test } from "node:test";
import assert from "node:assert/strict";
import { IdleCacheCompaction, type IdleCacheSnapshot } from "../src/tui/idle-cache-compaction.js";

function fixture(ttl = 300_000) {
  let now = 0, runs = 0;
  let state: IdleCacheSnapshot = { sessionId: "s", model: "anthropic/m", head: "h", enabled: true, idle: true,
    record: { id: "r1", sessionId: "s", model: "anthropic/m", providerId: "anthropic", at: 0,
      usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 100, cacheTtlMs: ttl } } };
  const scheduler = new IdleCacheCompaction(() => state, async () => { runs++; }, () => undefined, () => now);
  return { scheduler, time: (time: number) => { now = time; }, patch: (patch: Partial<IdleCacheSnapshot>) => { state = { ...state, ...patch }; },
    get state() { return state; }, get runs() { return runs; } };
}

test("idle compaction runs once before the reported 5m or 1h cache expiry", async () => {
  for (const ttl of [300_000, 3_600_000]) {
    const f = fixture(ttl); await f.scheduler.tick();
    const due = ttl - Math.min(120_000, ttl * 0.2);
    f.time(due - 1); await f.scheduler.tick(); assert.equal(f.runs, 0);
    f.time(due); await f.scheduler.tick(); assert.equal(f.runs, 1);
    await f.scheduler.tick(); assert.equal(f.runs, 1);
  }
});

test("busy input postpones compaction, expired caches and switched sessions cancel it", async () => {
  const f = fixture(); await f.scheduler.tick();
  f.patch({ idle: false }); f.time(245_000); await f.scheduler.tick(); assert.equal(f.runs, 0);
  f.patch({ idle: true }); await f.scheduler.tick(); assert.equal(f.runs, 1);
  for (const patch of [{ head: "other" }, { model: "other" }, { sessionId: "other" }, { enabled: false }]) {
    const g = fixture(); await g.scheduler.tick(); g.patch(patch); g.time(245_000);
    await g.scheduler.tick(); assert.equal(g.runs, 0);
  }
  const expired = fixture(); await expired.scheduler.tick(); expired.time(300_000); await expired.scheduler.tick(); assert.equal(expired.runs, 0);
});

test("cache hits renew the deadline and unknown TTLs never invent a deadline", async () => {
  const f = fixture(); await f.scheduler.tick();
  f.time(200_000);
  f.patch({ record: { ...f.state.record!, id: "r2", at: 200_000, usage: { inputTokens: 0, outputTokens: 1, cacheReadTokens: 100 } } });
  await f.scheduler.tick(); f.time(245_000); await f.scheduler.tick(); assert.equal(f.runs, 0);
  f.time(440_000); await f.scheduler.tick(); assert.equal(f.runs, 1);
  const unknown = fixture(); unknown.patch({ record: { ...unknown.state.record!, usage: { inputTokens: 100, outputTokens: 1, cacheReadTokens: 100 } } });
  unknown.time(999_999); await unknown.scheduler.tick(); assert.equal(unknown.runs, 0);
});

test("summarizer usage does not schedule a second compaction, even when the head changes", async () => {
  const f = fixture(); let runs = 0;
  const scheduler = new IdleCacheCompaction(() => f.state, async () => {
    runs++; f.patch({ head: "compacted", record: { ...f.state.record!, id: "summary", at: 240_000 } });
  }, () => undefined, () => 240_000);
  await scheduler.tick(); await scheduler.tick(); assert.equal(runs, 1);
});


test("a slow response does not extend the cache lease beyond the request's original expiry", async () => {
  const f = fixture();
  f.patch({ record: { ...f.state.record!, at: 240_000, requestStartedAt: 0 } });
  f.time(300_000); await f.scheduler.tick(); assert.equal(f.runs, 0);
});
