import { test } from "node:test";
import assert from "node:assert/strict";
import { OpenAICompatProvider } from "../src/providers/openai-compat.js";
import type { CompletionRequest } from "../src/core/types.js";

const request = (model: string): CompletionRequest => ({ model, system: "istruzioni", maxTokens: 64, effort: "low", signal: new AbortController().signal,
  messages: [{ role: "user", content: [{ type: "text", text: "ciao" }] }],
  tools: [{ name: "beni", description: "Legge i beni", inputSchema: { type: "object", properties: {} } }] });

const completed = 'data: {"type":"response.output_item.done","output_index":0,"item":{"type":"function_call","call_id":"c1","name":"beni","arguments":"{}"}}\n\n'
  + 'data: {"type":"response.completed","response":{"status":"completed"}}\n\n';

test("an OpenAI model that refuses tools on Chat Completions moves to Responses and stays there", async () => {
  const original = globalThis.fetch;
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  globalThis.fetch = (async (url, init) => {
    calls.push({ url: String(url), body: JSON.parse(String(init?.body)) });
    return String(url).endsWith("/responses")
      ? new Response(completed, { headers: { "content-type": "text/event-stream" } })
      : new Response('{"error":{"message":"check whether /v1/responses supports your model"}}', { status: 400 });
  }) as typeof fetch;
  try {
    const provider = new OpenAICompatProvider("openai", "OpenAI", "https://api.openai.com/v1", "k");
    const turn = await provider.complete(request("responses-only-test"));
    assert.equal(turn.stopReason, "tool_use");
    assert.equal(turn.toolCalls[0]?.name, "beni");
    await provider.complete(request("responses-only-test"));
    assert.deepEqual(calls.map((call) => new URL(call.url).pathname), ["/v1/chat/completions", "/v1/responses", "/v1/responses"]);
    assert.ok("max_completion_tokens" in calls[0]!.body && !("max_tokens" in calls[0]!.body));
    assert.equal(calls[1]!.body["instructions"], "istruzioni");
  } finally { globalThis.fetch = original; }
});

test("compatible hosts keep max_tokens and never move to Responses", async () => {
  const original = globalThis.fetch;
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  globalThis.fetch = (async (url, init) => {
    calls.push({ url: String(url), body: JSON.parse(String(init?.body)) });
    return new Response("try /v1/responses", { status: 400 });
  }) as typeof fetch;
  try {
    const turn = await new OpenAICompatProvider("mistral", "Mistral", "https://api.mistral.ai/v1", "k").complete(request("altro"));
    assert.equal(turn.stopReason, "error");
    assert.equal(calls.length, 1);
    assert.ok("max_tokens" in calls[0]!.body);
  } finally { globalThis.fetch = original; }
});
