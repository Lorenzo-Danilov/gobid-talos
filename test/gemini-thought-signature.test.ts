import { test } from "node:test";
import assert from "node:assert/strict";
import { OpenAICompatProvider, GEMINI_SKIP_SIGNATURE } from "../src/providers/openai-compat.js";
import type { Message } from "../src/core/types.js";

const chunk = (value: unknown) => `data: ${JSON.stringify(value)}\n\n`;

test("Gemini: la thought_signature della chiamata torna indietro, quelle mancanti usano il valore di salto", async (t) => {
  const bodies: Array<Record<string, unknown>> = [];
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    bodies.push(JSON.parse(String(init.body)));
    const sse = chunk({ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: "c1", type: "function",
      function: { name: "resolve", arguments: "{}" }, extra_content: { google: { thought_signature: "SIG-1" } } }] } }] })
      + chunk({ choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] }) + "data: [DONE]\n\n";
    return new Response(sse, { status: 200, headers: { "content-type": "text/event-stream" } });
  }) as typeof fetch;
  const provider = new OpenAICompatProvider("google", "Google Gemini", "https://example.test/v1", "k", ["gemini-x"]);
  const old: Message = { role: "assistant", content: [{ type: "tool_call", id: "c0", name: "resolve", input: {} }] };
  const base = { model: "gemini-x", system: "", tools: [], maxTokens: 100, signal: new AbortController().signal };
  const turn = await provider.complete({ ...base, messages: [{ role: "user", content: [{ type: "text", text: "ciao" }] }, old,
    { role: "tool", content: [{ type: "tool_result", callId: "c0", output: "ok" }] }] } as never);
  assert.equal(turn.toolCalls[0]?.thoughtSignature, "SIG-1");
  const sent = (bodies[0]!["messages"] as Array<Record<string, unknown>>).find((m) => m["tool_calls"]) as { tool_calls: Array<Record<string, any>> };
  assert.equal(sent.tool_calls[0]!["extra_content"].google.thought_signature, GEMINI_SKIP_SIGNATURE);

  await provider.complete({ ...base, messages: [{ role: "user", content: [{ type: "text", text: "ciao" }] },
    { role: "assistant", content: turn.toolCalls }, { role: "tool", content: [{ type: "tool_result", callId: "c1", output: "ok" }] }] } as never);
  const again = (bodies[1]!["messages"] as Array<Record<string, unknown>>).find((m) => m["tool_calls"]) as { tool_calls: Array<Record<string, any>> };
  assert.equal(again.tool_calls[0]!["extra_content"].google.thought_signature, "SIG-1");
});

test("altri provider OpenAI-compatibili non ricevono extra_content", async (t) => {
  const bodies: Array<Record<string, unknown>> = [];
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    bodies.push(JSON.parse(String(init.body)));
    return new Response(chunk({ choices: [{ index: 0, delta: { content: "ok" }, finish_reason: "stop" }] }) + "data: [DONE]\n\n",
      { status: 200, headers: { "content-type": "text/event-stream" } });
  }) as typeof fetch;
  const provider = new OpenAICompatProvider("openai", "OpenAI", "https://example.test/v1", "k", ["m"]);
  await provider.complete({ model: "m", system: "", tools: [], maxTokens: 100, signal: new AbortController().signal,
    messages: [{ role: "assistant", content: [{ type: "tool_call", id: "c0", name: "x", input: {}, thoughtSignature: "S" }] },
      { role: "tool", content: [{ type: "tool_result", callId: "c0", output: "ok" }] }] } as never);
  assert.ok(!JSON.stringify(bodies[0]).includes("extra_content"));
});
