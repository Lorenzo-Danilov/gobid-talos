import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isContextOverflowError } from "../src/core/context-overflow.js";
import { customProviderProblems, loadCustomProviders } from "../src/core/custom-providers.js";
import type { CompletionRequest, ModelTurn, Provider } from "../src/core/types.js";
import { defaultRegistry } from "../src/providers/registry.js";
import { retryAfter } from "../src/providers/retry-after.js";
import { DEFAULT_RETRY, withRetry } from "../src/providers/retry.js";

const request = (extra: object = {}) => ({ model: "claude-sonnet-4-6", system: "", messages: [{ role: "user", content: [{ type: "text", text: "ciao" }] }], tools: [], maxTokens: 10, signal: new AbortController().signal, ...extra }) as unknown as CompletionRequest;

test("retry-after is read as seconds, milliseconds or a date", () => {
  const now = Date.UTC(2026, 11, 28), read = (headers: Record<string, string>) => retryAfter(new Headers(headers), now).retryAfterMs;
  assert.deepEqual([read({ "retry-after": "7" }), read({ "retry-after-ms": "250", "retry-after": "9" }), read({ "retry-after": new Date(now + 5000).toUTCString() }), read({ "retry-after": "presto" }), read({})], [7000, 250, 5000, undefined, undefined]);
});

test("Talos waits as long as the service asks, and gives up when it is too long", async () => {
  const attempts = async (retryAfterMs: number, extra: object = {}) => {
    const at: number[] = [], refusal: ModelTurn = { text: "Errore (429): rate limit, please slow down", toolCalls: [], stopReason: "error", retryAfterMs };
    const inner = { id: "x", label: "x", models: [], complete: async () => { at.push(Date.now()); return at.length === 1 ? refusal : { text: "ok", toolCalls: [], stopReason: "end" as const }; } } as Provider;
    const result = await withRetry(inner, { ...DEFAULT_RETRY, baseDelayMs: 1 }).complete(request(extra));
    return { text: result.text, calls: at.length, waited: (at[1] ?? at[0]!) - at[0]! };
  };
  const short = await attempts(300);
  assert.equal(short.text, "ok"); assert.ok(short.waited >= 290, String(short.waited));
  assert.equal((await attempts(3_600_000)).calls, 1);
  assert.equal((await attempts(60_000, { failover: true })).calls, 1);
});

test("a gateway token goes only to the gateway, as Bearer", async t => {
  const seen: Record<string, unknown>[] = [];
  const server = createServer((req, res) => { seen.push({ url: req.url, authorization: req.headers.authorization, key: req.headers["x-api-key"] }); res.writeHead(429, { "retry-after": "3600" }); res.end("{}"); });
  await new Promise<void>(done => server.listen(0, "127.0.0.1", done)); t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`, home = { HOME: "/nowhere", TALOS_CONFIG_DIR: "/nowhere", TALOS_NO_GLOBAL_CONFIG: "1" };
  const provider = defaultRegistry({ ...home, TALOS_ANTHROPIC_BASE_URL: base, ANTHROPIC_AUTH_TOKEN: "gettone", ANTHROPIC_API_KEY: "chiave" }, { detectOAuth: false }).get("anthropic")!;
  assert.equal((await provider.complete(request())).retryAfterMs, 3_600_000);
  assert.match(String(seen[0]!["url"]), /^\/v1\/messages/);
  assert.deepEqual([seen[0]!["authorization"], seen[0]!["key"]], ["Bearer gettone", undefined]);
  assert.equal(defaultRegistry({ ...home, ANTHROPIC_AUTH_TOKEN: "gettone" }, { detectOAuth: false }).get("anthropic"), undefined);
});

test("a full context is recognized from more services, a rate limit is not", () => {
  for (const text of ["the request exceeds the available context size", "Trying to keep the first 9 tokens when context the overflows: greater than the context length", "context window exceeds limit (2013)", "Invalid request: Your request exceeded model token limit: 8192", "tokens in request more than max tokens allowed", "Please reduce the length of the messages or completion.", "prompt too long; exceeded max context length by 12 tokens", "model_context_window_exceeded"])
    assert.equal(isContextOverflowError(text), true, text);
  for (const text of ["Errore (429): rate limit, exceeded token limit per minute", "connection reset", "exceeded your monthly spend"]) assert.equal(isContextOverflowError(text), false, text);
});

test("a custom service that is not valid is named with the reason", t => {
  const root = mkdtempSync(join(tmpdir(), "talos-servizi-")); t.after(() => rmSync(root, { recursive: true, force: true })); mkdirSync(join(root, "config"));
  const good = { label: "Buono", baseUrl: "https://a.example/v1", apiKey: "k", models: ["m"] }, env = { HOME: root, TALOS_CONFIG_DIR: join(root, "config") };
  writeFileSync(join(root, "config", "config.json"), JSON.stringify({ customProviders: { "custom-buono": good, ufficio: good, "custom-vuoto": { ...good, models: [] }, "custom-rotto": {} } }));
  assert.deepEqual(loadCustomProviders(env).map(item => item.id), ["custom-buono"]);
  const problems = customProviderProblems(env);
  assert.deepEqual(problems.map(item => item.id), ["ufficio", "custom-vuoto", "custom-rotto"]);
  assert.match(problems[0]!.reason, /Identificatore/); assert.match(problems[2]!.reason, /servono label/);
});
