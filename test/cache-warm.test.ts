import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { keepCacheWarm, warmRenewals } from "../src/core/cache-warm.js";
import { RunBudget, type BudgetLimits } from "../src/core/run-budget.js";
import { trackSessionUsage } from "../src/core/session-usage.js";
import { runTurn, type AgentDeps } from "../src/core/agent.js";
import { buildConfig } from "../src/core/config.js";
import { Session } from "../src/core/session.js";
import { AnthropicProvider } from "../src/providers/anthropic.js";
import { AnthropicOAuthProvider } from "../src/providers/anthropic-oauth.js";
import { ToolRegistry } from "../src/tools/registry.js";
import type { AgentEvent, CompletionRequest, ModelTurn, Provider, Usage } from "../src/core/types.js";

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const CACHED: Usage = { inputTokens: 5, outputTokens: 5, cacheReadTokens: 30_000, cacheTtlMs: 1000 };
const ON = { TALOS_CACHE_WARM: "1", TALOS_CONFIG_DIR: "/nonexistent" };

function setup(t: { after(run: () => void): void }, options: { limits?: BudgetLimits; reply?: (request: CompletionRequest) => Promise<ModelTurn>; id?: string } = {}) {
  const root = mkdtempSync(join(tmpdir(), "cache-warm-")); t.after(() => rmSync(root, { recursive: true, force: true }));
  const session = Session.create(root), requests: CompletionRequest[] = [], events: AgentEvent[] = [], sink = (event: AgentEvent) => { events.push(event); };
  const budget = options.limits && new RunBudget(options.limits, async (_model, input, output) => (input + output) / 1_000_000);
  const raw: Provider = { id: options.id ?? "anthropic", models: ["m"], complete: async request => { requests.push(request);
    return options.reply ? options.reply(request) : { text: "", toolCalls: [], stopReason: "max_tokens", usage: { inputTokens: 0, outputTokens: 1, cacheReadTokens: 30_000 } } as unknown as ModelTurn; } };
  const provider = trackSessionUsage(budget ? budget.meter(raw) : raw, root, session.id, sink);
  const request = { model: "m", system: "s", messages: [{ role: "user", content: "hi" }], tools: [], maxTokens: 900, effort: "high", signal: new AbortController().signal, onDelta: () => {} } as unknown as CompletionRequest;
  const start = (env: NodeJS.ProcessEnv = ON, usage: Usage = CACHED) => keepCacheWarm({ provider, request, usage, requestedAt: Date.now(), env, budget, sessionDir: root, sessionId: session.id, sink });
  return { requests, events, budget, request, start };
}

test("it stays off by default, for small prefixes and for other providers", async t => {
  const own = setup(t), other = setup(t, { id: "openai" });
  const stops = [own.start({ TALOS_CONFIG_DIR: "/nonexistent" }), own.start(ON, { ...CACHED, cacheReadTokens: 500 }), other.start()];
  await pause(1100); for (const stop of stops) stop();
  assert.equal(own.requests.length + other.requests.length, 0);
});

test("a long wait renews the same prefix, up to the limit, and counts the spending", async t => {
  const { requests, events, budget, request, start } = setup(t, { limits: { tokens: 1_000_000 } }), before = JSON.stringify(request);
  const stop = start({ ...ON, TALOS_CACHE_WARM_MAX: "2" }); await pause(2900); stop();
  assert.equal(requests.length, 2);
  const { signal: _signal, ...sent } = requests[0]!;
  assert.deepEqual(sent, { model: "m", system: "s", messages: request.messages, tools: [], effort: "high", maxTokens: 1, usagePurpose: "auxiliary" });
  assert.equal(JSON.stringify(request), before);
  assert.equal(budget!.usage.tokens, 60_002);
  assert.deepEqual(events.map(event => event.type === "usage" && event.record.purpose), ["auxiliary", "auxiliary"]);
  assert.deepEqual([warmRenewals({}), warmRenewals({ TALOS_CACHE_WARM_MAX: "99" }), warmRenewals({ TALOS_CACHE_WARM_MAX: "x" })], [5, 10, 5]);
});

test("nothing is sent once the tool has finished or when the limit is close", async t => {
  const quick = setup(t), poor = setup(t, { limits: { tokens: 50_000 } }), costly = setup(t, { limits: { costUsd: 0.05 } });
  quick.start()(); const stops = [poor.start(), costly.start()];
  await pause(1100); for (const stop of stops) stop();
  assert.deepEqual([quick.requests.length, poor.requests.length, costly.requests.length], [0, 0, 0]);
});

test("a renewal cut short is cancelled and still counted", async t => {
  const { requests, events, budget, start } = setup(t, { limits: { tokens: 1_000_000 }, reply: request => new Promise((_, reject) => request.signal.addEventListener("abort", () => reject(new Error("aborted")))) });
  const stop = start(); await pause(1100); assert.equal(requests.length, 1); assert.equal(requests[0]!.signal.aborted, false);
  stop(); await pause(10);
  assert.equal(requests[0]!.signal.aborted, true); assert.equal(budget!.usage.tokens, 30_001); assert.equal(events.length, 1);
});

test("a renewal that finds no cache is the last one", async t => {
  const { requests, start } = setup(t, { reply: async () => ({ text: "", toolCalls: [], stopReason: "max_tokens", usage: { inputTokens: 30_000, outputTokens: 1 } }) as unknown as ModelTurn });
  const stop = start(); await pause(1900); stop();
  assert.equal(requests.length, 1);
});

test("Claude receives the same request, headers included, with one output token", async t => {
  const sent: { headers: Record<string, string>; body: Record<string, unknown> }[] = [], original = globalThis.fetch; t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = (async (_url: unknown, init: { body: string; headers: Record<string, string> }) => { sent.push({ headers: init.headers, body: JSON.parse(String(init.body)) }); return new Response("data: {\"type\":\"message_stop\"}\n\n"); }) as unknown as typeof fetch;
  const nothing = () => {}, callbacks = { onDelta: nothing, onToolDelta: nothing, onToolReady: nothing, onReasoning: nothing, onActivity: nothing, onLimitWait: async () => {}, onSleep: nothing, onAdvisor: nothing };
  const full = { ...setup(t).request, ...callbacks, model: "claude-opus-5-6", advisorModel: "claude-fable-5-2", turnContext: "today", sessionId: "chat", contextWindow: 1_000_000,
    messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }], tools: [{ name: "slow", description: "slow", inputSchema: { type: "object", properties: {} } }] } as unknown as CompletionRequest;
  for (const provider of [new AnthropicProvider("key"), new AnthropicOAuthProvider({ accessToken: "fixture", refreshToken: "", expiresAt: Date.now() + 3_600_000 }, {})]) {
    sent.length = 0;
    await provider.complete(full);
    const stop = keepCacheWarm({ provider, request: full, usage: CACHED, requestedAt: Date.now(), env: ON, sessionDir: "/nonexistent", sessionId: "s", sink: () => {} });
    await pause(1100); stop();
    assert.equal(sent.length, 2, provider.id); assert.equal(sent[1]!.body["max_tokens"], 1);
    assert.match(JSON.stringify(sent[0]), /advisor/);
    assert.deepEqual({ ...sent[1]!.body, max_tokens: 0 }, { ...sent[0]!.body, max_tokens: 0 });
    assert.deepEqual(sent[1]!.headers["anthropic-beta"], sent[0]!.headers["anthropic-beta"]);
  }
});

test("in a real turn the conversation is the same with or without renewals", async t => {
  const run = async (env: NodeJS.ProcessEnv) => {
    const root = mkdtempSync(join(tmpdir(), "cache-warm-turn-")); t.after(() => rmSync(root, { recursive: true, force: true }));
    const all = { HOME: root, TALOS_CONFIG_DIR: join(root, "config"), TALOS_NO_GLOBAL_CONFIG: "1", TALOS_AUTO_TITLE: "0", ...env };
    const config = { ...buildConfig({ cwd: root, env: all }), sessionDir: join(root, "sessions") }, session = Session.create(config.sessionDir), tools = new ToolRegistry();
    tools.register({ name: "slow", description: "slow", schema: { type: "object" }, handler: async () => { await pause(1200); return { output: "done" }; } } as unknown as Parameters<ToolRegistry["register"]>[0]);
    const requests: CompletionRequest[] = [];
    const provider: Provider = { id: "anthropic", models: ["m"], complete: async request => { requests.push(request);
      const first = request.maxTokens !== 1 && !JSON.stringify(request.messages).includes("tool_result");
      return { text: first ? "" : "end", toolCalls: first ? [{ type: "tool_call", id: "slow-1", name: "slow", input: {} }] : [], stopReason: first ? "tool_use" : "end_turn", usage: CACHED } as unknown as ModelTurn; } };
    await runTurn({ config: { ...config, model: "m" }, provider, tools, session, env: all, confirm: async () => true } as unknown as AgentDeps, "go", () => {}, new AbortController().signal);
    return { requests, history: session.history().map(message => JSON.stringify([message.role, message.content])) };
  };
  const cold = await run({}), warm = await run({ TALOS_CACHE_WARM: "1" });
  assert.equal(cold.requests.filter(request => request.maxTokens === 1).length, 0);
  const renewals = warm.requests.filter(request => request.maxTokens === 1);
  assert.equal(renewals.length, 1);
  assert.deepEqual(renewals[0]!.messages, warm.requests[0]!.messages); assert.equal(renewals[0]!.system, warm.requests[0]!.system); assert.deepEqual(renewals[0]!.tools, warm.requests[0]!.tools);
  assert.deepEqual(warm.history, cold.history);
});
