import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runTurn, type AgentDeps } from "../src/core/agent.js";
import { buildConfig } from "../src/core/config.js";
import { RestingCache, restingCacheCap } from "../src/core/resting-cache.js";
import { Session } from "../src/core/session.js";
import { _resetModelsDevCache } from "../src/providers/models-dev.js";
import { ToolRegistry } from "../src/tools/registry.js";
import type { AgentEvent, CompletionRequest, ModelTurn, Provider, Usage } from "../src/core/types.js";

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const CACHED: Usage = { inputTokens: 5, outputTokens: 5, cacheReadTokens: 100_000, cacheTtlMs: 500 };
const RENEWAL = 0.050025;

function setup(t: TestContext, cap: string | undefined, usage: Usage = { inputTokens: 0, outputTokens: 1, cacheReadTokens: 100_000 }) {
  const root = mkdtempSync(join(tmpdir(), "resting-cache-")); mkdirSync(join(root, "cache"));
  writeFileSync(join(root, "cache", "models.dev.json"), JSON.stringify({ fetchedAt: Date.now(), data: { anthropic: { models: { m: { cost: { input: 5, output: 25, cache_read: 0.5, cache_write: 6.25 } } } } } }));
  _resetModelsDevCache(); t.after(() => { _resetModelsDevCache(); rmSync(root, { recursive: true, force: true }); });
  const env = { HOME: root, TALOS_CONFIG_DIR: root, TALOS_AUTO_TITLE: "0", ...(cap ? { TALOS_CACHE_REST_USD: cap } : {}) };
  const renewals: CompletionRequest[] = [], events: AgentEvent[] = [], tools = new ToolRegistry();
  const config = { ...buildConfig({ cwd: root, env }), sessionDir: join(root, "sessions"), model: "m" }, session = Session.create(config.sessionDir);
  const provider: Provider = { id: "anthropic", models: ["m", "ignoto"], complete: async request => {
    if (request.maxTokens === 1) renewals.push(request);
    return { text: "fine", toolCalls: [], stopReason: "end_turn", usage: request.maxTokens === 1 ? usage : CACHED } as unknown as ModelTurn;
  } };
  const cache = new RestingCache(event => { events.push(event); }), chat: { session: unknown; config: { model: string } } = { session, config: { model: "m" } };
  t.after(() => cache.stop());
  const turn = async (model = "m") => { const controller = new AbortController();
    await runTurn({ config: { ...config, model }, provider, tools, session, env, confirm: async () => true, restingCache: cache.forChat(chat) } as unknown as AgentDeps, "ciao", () => {}, controller.signal); controller.abort(); };
  return { renewals, cache, chat, session, turn, root };
}

test("it is off by default and needs a positive amount", async t => {
  const { renewals, cache, turn, root } = setup(t, undefined); await turn();
  assert.equal(cache.active, false); await pause(600); assert.equal(renewals.length, 0);
  assert.deepEqual(["0", "-1", "x", "0.5"].map(value => restingCacheCap({ TALOS_NO_GLOBAL_CONFIG: "1", TALOS_CACHE_REST_USD: value })), [undefined, undefined, undefined, 0.5]);
  writeFileSync(join(root, "config.json"), JSON.stringify({ cacheRestUsd: 2 })); assert.equal(restingCacheCap({ TALOS_CONFIG_DIR: root }), 2);
});

test("after the answer the cache is renewed until the amount is spent", async t => {
  const { renewals, cache, turn } = setup(t, String(RENEWAL * 2.5)); await turn();
  assert.equal(cache.active, true); await pause(1500);
  assert.equal(renewals.length, 2); assert.equal(cache.active, false); assert.equal(renewals[0]!.signal.aborted, false);
});

test("a new message, another model or a changed chat end the renewals", async t => {
  const own = setup(t, "5"); await own.turn(); own.cache.forChat(own.chat); assert.equal(own.cache.active, false);
  await own.turn(); own.chat.config = { model: "altro" }; await pause(500); assert.equal(own.cache.active, false);
  own.chat.config = { model: "m" }; await own.turn(); await own.session.append({ role: "user", content: [{ type: "text", text: "altro" }] }); await pause(500);
  assert.deepEqual([own.cache.active, own.renewals.length], [false, 0]);
});

test("a missed cache or an unknown price stop it", async t => {
  const missed = setup(t, "5", { inputTokens: 100_000, outputTokens: 1 }); await missed.turn(); await pause(1000);
  assert.deepEqual([missed.renewals.length, missed.cache.active], [1, false]);
  await missed.turn("ignoto"); assert.equal(missed.cache.active, false);
});
