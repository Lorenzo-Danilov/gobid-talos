import { test } from "node:test";
import assert from "node:assert/strict";
import { formatWebSearchAnswer, webSearchTrace } from "../src/web-access/sources.js";
import { supportsWebSearch, webSearchModel, webSearchTool } from "../src/web-access/web-search-tool.js";
import { ANTHROPIC_WEB_SEARCH_TOOL, anthropicTools } from "../src/providers/anthropic.js";
import { AnthropicContentCollector } from "../src/providers/anthropic-native-content.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import type { CompletionRequest, ModelTurn, Provider, ToolContext } from "../src/core/types.js";

const request = (patch: Partial<CompletionRequest> = {}): CompletionRequest =>
  ({ system: "", messages: [], tools: [], model: "m", maxTokens: 100, signal: new AbortController().signal, ...patch } as CompletionRequest);

function fakeProvider(id: string, models: readonly string[], turn: (req: CompletionRequest) => ModelTurn, seen: CompletionRequest[] = []): Provider {
  return { id, models, complete: async req => { seen.push(req); return turn(req); } };
}

test("Anthropic aggiunge lo strumento di ricerca solo se richiesto", () => {
  assert.equal(anthropicTools(request()).length, 0);
  assert.deepEqual(anthropicTools(request({ webSearch: true })), [ANTHROPIC_WEB_SEARCH_TOOL]);
});

test("il contenuto nativo Anthropic conserva ricerche, risultati e citazioni", () => {
  const collector = new AnthropicContentCollector();
  const events: Record<string, unknown>[] = [
    { type: "content_block_start", index: 0, content_block: { type: "server_tool_use", id: "s1", name: "web_search", input: {} } },
    { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: "{\"query\":\"node 24 lts\"}" } },
    { type: "content_block_stop", index: 0 },
    { type: "content_block_start", index: 1, content_block: { type: "web_search_tool_result", tool_use_id: "s1", content: [
      { type: "web_search_result", url: "https://nodejs.org/en/about/previous-releases", title: "Node.js Releases" },
      { type: "web_search_result", url: "https://github.com/nodejs/release", title: "nodejs/release" }] } },
    { type: "content_block_stop", index: 1 },
    { type: "content_block_start", index: 2, content_block: { type: "text", text: "" } },
    { type: "content_block_delta", index: 2, delta: { type: "text_delta", text: "Node 24 e' LTS." } },
    { type: "content_block_delta", index: 2, delta: { type: "citations_delta", citation: { type: "web_search_result_location", url: "https://nodejs.org/en/about/previous-releases", title: "Node.js Releases", cited_text: "24 LTS" } } },
    { type: "content_block_stop", index: 2 },
    { type: "message_stop" },
  ];
  for (const event of events) collector.push(event);
  const native = collector.finish("claude-sonnet", [{ type: "text", text: "Node 24 e' LTS." }]);
  assert.ok(native, "il collettore non deve invalidarsi con citations_delta");
  const trace = webSearchTrace({ nativeContent: native });
  assert.deepEqual(trace.queries, ["node 24 lts"]);
  assert.deepEqual(trace.cited.map(source => source.url), ["https://nodejs.org/en/about/previous-releases"]);
  assert.deepEqual(trace.found.map(source => source.url), ["https://github.com/nodejs/release"]);
});

test("legge ricerche e fonti da Responses e da Gemini", () => {
  const responses = webSearchTrace({ webSearchRaw: { format: "responses", items: [
    { type: "web_search_call", status: "completed", action: { type: "search", query: "bun 2 release", sources: [{ type: "url", url: "https://bun.sh/blog" }] } },
    { type: "message", role: "assistant", content: [{ type: "output_text", text: "x", annotations: [{ type: "url_citation", url: "https://bun.sh/blog/bun-v2?utm_source=openai", title: "Bun 2" }] }] },
  ] } });
  assert.deepEqual(webSearchTrace({ nativeContent: { format: "responses", model: "gpt", contentDigest: "", blocks: [
    { type: "web_search_call", action: { query: "q" } }] } }).queries, ["q"]);
  assert.deepEqual(responses.queries, ["bun 2 release"]);
  assert.deepEqual(responses.cited, [{ url: "https://bun.sh/blog/bun-v2", title: "Bun 2" }]);
  assert.deepEqual(responses.found, [{ url: "https://bun.sh/blog", title: "bun.sh" }]);
  const gemini = webSearchTrace({ webSearchRaw: { format: "gemini", grounding: { webSearchQueries: ["deno 3"], groundingChunks: [
    { web: { uri: "https://deno.com/blog/v3", title: "deno.com" } }, { web: { uri: "javascript:alert(1)", title: "x" } }, { web: { uri: "https://example.org", title: "example" } }],
    groundingSupports: [{ groundingChunkIndices: [0] }] } } });
  assert.deepEqual(gemini.queries, ["deno 3"]);
  assert.deepEqual(gemini.cited.map(source => source.url), ["https://deno.com/blog/v3"]);
  assert.deepEqual(gemini.found.map(source => source.url), ["https://example.org/"]);
});

test("formatta risposta, fonti e ricerche", () => {
  const text = formatWebSearchAnswer("Risposta", { queries: ["q1", "q2"], cited: [{ title: "A", url: "https://a.dev/" }], found: [{ title: "B", url: "https://b.dev/" }] }, "anthropic/claude");
  assert.equal(text, "Risposta\n\nFonti:\n1. A - https://a.dev/\n2. B - https://b.dev/\n\nRicerche: q1 · q2\nModello: anthropic/claude");
  assert.match(formatWebSearchAnswer("", { queries: [], cited: [], found: [] }, "m"), /Nessuna risposta[\s\S]*non ha restituito link/);
});

test("sceglie il modello attivo se supporta la ricerca, altrimenti un provider che la supporta", () => {
  const providers = new ProviderRegistry();
  providers.register(fakeProvider("openai", ["gpt-4.1"], () => ({ text: "", toolCalls: [], stopReason: "end" })));
  assert.match(String((webSearchModel(providers, "openai/gpt-4.1", {}) as { error: string }).error), /Nessun provider/);
  providers.register(fakeProvider("claude-code", ["claude-haiku-4-5", "claude-sonnet-4-5", "claude-sonnet-5-0"], () => ({ text: "", toolCalls: [], stopReason: "end" })));
  const fallback = webSearchModel(providers, "openai/gpt-4.1", {});
  assert.equal("name" in fallback && fallback.name, "claude-code/claude-sonnet-5-0");
  const active = webSearchModel(providers, "claude-code/claude-haiku-4-5", {});
  assert.equal("name" in active && active.resolved.modelId, "claude-haiku-4-5");
  assert.match(String((webSearchModel(providers, "x", { TALOS_WEB_SEARCH_MODEL: "openai/gpt-4.1" }) as { error: string }).error), /non ha la ricerca web nativa/);
  assert.equal(supportsWebSearch({ id: "chatgpt" }), true);
  assert.equal(supportsWebSearch({ id: "openrouter" }), false);
});

test("lo strumento chiede la ricerca nativa senza altri strumenti e restituisce le fonti", async () => {
  const seen: CompletionRequest[] = [];
  const providers = new ProviderRegistry();
  providers.register(fakeProvider("gemini-cli", ["gemini-3-flash"], () => ({ text: "Deno 3 e' uscito.", toolCalls: [], stopReason: "end",
    webSearchRaw: { format: "gemini", grounding: { webSearchQueries: ["deno 3"], groundingChunks: [{ web: { uri: "https://deno.com/blog/v3", title: "deno.com" } }] } } }), seen));
  const tool = webSearchTool(() => providers, () => ({ model: "gemini-cli/gemini-3-flash", sessionDir: "/tmp" }) as never);
  const ctx = { signal: new AbortController().signal, env: {} } as unknown as ToolContext;
  const output = await tool.handler({ query: "deno 3", urls: ["https://deno.com"] }, ctx);
  assert.equal(seen.length, 1);
  assert.equal(seen[0]!.webSearch, true);
  assert.deepEqual(seen[0]!.tools, []);
  assert.match(JSON.stringify(seen[0]!.messages), /deno 3[\s\S]*https:\/\/deno.com/);
  assert.match(String(output), /Deno 3 e' uscito\.\n\nFonti:\n1\. deno\.com - https:\/\/deno\.com\/blog\/v3\n\nRicerche: deno 3\nModello: gemini-cli\/gemini-3-flash/);
  await assert.rejects(() => Promise.resolve(tool.handler({ query: " " }, ctx)), /vuota/);
  await assert.rejects(() => Promise.resolve(tool.handler({ query: "x", urls: ["file:///etc/passwd"] }, ctx)), /URL non valido/);
  providers.remove("gemini-cli");
  providers.register(fakeProvider("gemini-cli", ["gemini-3-flash"], () => ({ text: "HTTP 429 quota", toolCalls: [], stopReason: "error" })));
  await assert.rejects(() => Promise.resolve(tool.handler({ query: "x" }, ctx)), /Ricerca web non riuscita[\s\S]*429/);
});
