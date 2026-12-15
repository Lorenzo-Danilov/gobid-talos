import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultRegistry, parseCustomModels, proxyUrl } from "../src/providers/registry.js";
import { withSystemCache, applyMessageCache, parseAnthropicStream } from "../src/providers/anthropic.js";

function streamOf(chunks: readonly string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
}

function reg(env: Record<string, string>) {
  return defaultRegistry(env as unknown as NodeJS.ProcessEnv, { detectOAuth: false });
}

test("parseCustomModels: parsing provider:model", () => {
  const m = parseCustomModels({ TALOS_CUSTOM_MODELS: "openai:o9, xai:grok-custom" } as unknown as NodeJS.ProcessEnv);
  assert.deepEqual(m.get("openai"), ["o9"]);
  assert.deepEqual(m.get("xai"), ["grok-custom"]);
});

test("custom models: aggiunti ai modelli del provider", () => {
  const r = reg({ OPENAI_API_KEY: "k", TALOS_CUSTOM_MODELS: "openai:o9" });
  const openai = r.get("openai");
  assert.ok(openai?.models.includes("o9"));
});

test("provider-scoped API key: TALOS_<ID>_API_KEY abilita il provider", () => {
  const r = reg({ TALOS_OPENAI_API_KEY: "scoped" });
  assert.ok(r.get("openai"), "openai abilitato dalla chiave scoped");
});

test("selective base entry point: TALOS_<ID>_BASE_URL override", () => {
  const r = reg({ XAI_API_KEY: "k", TALOS_XAI_BASE_URL: "https://custom.example/v1" });
  assert.ok(r.get("xai"));
});

test("proxyUrl: legge TALOS_HTTP_PROXY poi HTTPS_PROXY", () => {
  assert.equal(proxyUrl({ TALOS_HTTP_PROXY: "http://p:8080" } as unknown as NodeJS.ProcessEnv), "http://p:8080");
  assert.equal(proxyUrl({ HTTPS_PROXY: "http://q:3128" } as unknown as NodeJS.ProcessEnv), "http://q:3128");
  assert.equal(proxyUrl({} as NodeJS.ProcessEnv), undefined);
});

test("prompt caching: withSystemCache marca cache_control", () => {
  const sys = withSystemCache("istruzioni") as { text: string; cache_control: { type: string } }[];
  assert.equal(sys[0]?.text, "istruzioni");
  assert.equal(sys[0]?.cache_control.type, "ephemeral");
});

test("prompt caching: applyMessageCache marca gli ultimi due messaggi", () => {
  const input = [
    { role: "user", content: [{ type: "text", text: "a" }] },
    { role: "assistant", content: [{ type: "text", text: "b" }] },
    { role: "user", content: [{ type: "text", text: "c" }] },
  ];
  const msgs = applyMessageCache(input) as typeof input;
  assert.equal((input[2]?.content[0] as Record<string, unknown>)["cache_control"], undefined);
  assert.deepEqual((msgs[2]?.content[0] as Record<string, unknown>)["cache_control"], { type: "ephemeral" });
  assert.deepEqual((msgs[1]?.content[0] as Record<string, unknown>)["cache_control"], { type: "ephemeral" });
  assert.equal((msgs[0]?.content[0] as Record<string, unknown>)["cache_control"], undefined);
});

test("prompt caching: applyMessageCache regge lista vuota e messaggi senza blocchi", () => {
  assert.deepEqual(applyMessageCache([]), []);
  const degenerate = [{ role: "user", content: [] }, { role: "user" }];
  assert.deepEqual(applyMessageCache(degenerate), degenerate);
});

test("anthropic: argomenti di tool troncati non diventano una chiamata vuota", async () => {
  const chunks = [
    'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"tu_1","name":"write_file","input":{}}}\n\n',
    'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\\"path\\":\\"src/gran'
      + 'de.ts\\",\\"content\\":\\"riga uno"}}\n\n',
    'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"max_tokens"}}\n\n',
  ];
  const turn = await parseAnthropicStream(streamOf(chunks));
  assert.equal(turn.toolCalls.length, 1);
  assert.equal(turn.stopReason, "max_tokens");
  assert.ok((turn.toolCalls[0]?.inputTruncatedChars ?? 0) > 0, "il troncamento deve essere dichiarato");
  assert.deepEqual(turn.toolCalls[0]?.input, {});
});

test("anthropic: una chiamata legittimamente senza argomenti non e' troncata", async () => {
  const chunks = [
    'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"tu_2","name":"bash_output","input":{}}}\n\n',
    'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{}"}}\n\n',
    'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"tool_use"}}\n\n',
  ];
  const turn = await parseAnthropicStream(streamOf(chunks));
  assert.equal(turn.toolCalls[0]?.inputTruncatedChars, undefined);
});
