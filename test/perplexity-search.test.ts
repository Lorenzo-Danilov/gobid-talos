import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { perplexityKey, perplexitySearch, usesPerplexity } from "../src/web-access/perplexity-search.js";
import { webSearchTool } from "../src/web-access/web-search-tool.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { saveCredential } from "../src/core/credentials.js";

const key = ["fake", "search", "key"].join("-");
const home = () => ({ TALOS_CONFIG_DIR: mkdtempSync(join(tmpdir(), "talos-perplexity-")) });
const context = (env: NodeJS.ProcessEnv, asked: string[] = [], allowed = true) => ({ cwd: tmpdir(), env, signal: new AbortController().signal, confirm: async (action: string, detail: string) => { asked.push(action + " " + detail); return allowed; } });
const reply = { results: [{ title: "First\x1b[31m page", url: "https://one.example/a", snippet: "Version\n2.0", date: "2026-01-01" }, { title: "Bad", url: "javascript:alert(1)", snippet: "x" }] };

test("Perplexity is used only when chosen or when no native search exists", () => {
  const env = home();
  assert.equal(usesPerplexity(env, false), false);
  assert.equal(usesPerplexity({ ...env, PERPLEXITY_API_KEY: key }, false), true);
  assert.equal(usesPerplexity({ ...env, PERPLEXITY_API_KEY: key }, true), false);
  assert.equal(usesPerplexity({ ...env, PERPLEXITY_API_KEY: key, TALOS_WEB_SEARCH_MODEL: "perplexity" }, true), true);
  assert.equal(usesPerplexity({ ...env, PERPLEXITY_API_KEY: key, TALOS_WEB_SEARCH_MODEL: "anthropic/x" }, false), false);
  saveCredential(env, "perplexity", { apiKey: key });
  assert.equal(perplexityKey(env), key);
});

test("the search asks first, sends the documented request and returns bounded sources", async () => {
  const env = { ...home(), PERPLEXITY_API_KEY: key }, asked: string[] = [], calls: { url: string; init: RequestInit }[] = [];
  const fetcher = (async (url, init) => { calls.push({ url: String(url), init: init! }); return Response.json(reply); }) as typeof fetch;
  const text = await perplexitySearch("latest version", ["https://known.example/"], context(env, asked), fetcher);
  assert.equal(calls[0]?.url, "https://api.perplexity.ai/search");
  assert.equal(new Headers(calls[0]?.init.headers).get("authorization"), "Bearer " + key);
  assert.deepEqual(JSON.parse(String(calls[0]?.init.body)), { query: "latest version", max_results: 10 });
  assert.match(asked[0]!, /Perplexity.*latest version/);
  assert.match(text, /Version 2\.0/); assert.match(text, /https:\/\/one\.example\/a/); assert.match(text, /non fidato/); assert.match(text, /web_fetch/);
  assert.doesNotMatch(text, /javascript:|\x1b/);
  await assert.rejects(perplexitySearch("x", [], context(env, [], false), fetcher), /non autorizzata/);
  assert.equal(calls.length, 1);
});

test("errors name the status without revealing the key", async () => {
  const env = { ...home(), PERPLEXITY_API_KEY: key };
  const failing = (async () => Response.json({ error: { message: "Invalid " + key } }, { status: 401 })) as typeof fetch;
  await assert.rejects(perplexitySearch("x", [], context(env), failing), (error: Error) => /401/.test(error.message) && !error.message.includes(key));
  await assert.rejects(perplexitySearch("x", [], context(env), (async () => new Response("oops")) as typeof fetch), /non valida/);
  await assert.rejects(perplexitySearch("x".repeat(9000), [], context(env)), /troppo lunga/);
  await assert.rejects(perplexitySearch("x", [], context(home())), /PERPLEXITY_API_KEY/);
});

test("web_search reaches Perplexity when no account has native search", async t => {
  const original = globalThis.fetch; t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = (async () => Response.json(reply)) as typeof fetch;
  const tool = webSearchTool(() => new ProviderRegistry([]), () => ({ model: "" }) as never);
  assert.match(String(await tool.handler({ query: "news" }, context({ ...home(), PERPLEXITY_API_KEY: key }) as never)), /perplexity\/search/);
});
