import { test } from "node:test";
import assert from "node:assert/strict";
import { parseStream as parseAnthropicStream } from "../src/providers/anthropic.js";
import { parseStream as parseCompatStream } from "../src/providers/openai-compat.js";
import { parseResponsesStream } from "../src/providers/openai-oauth.js";
import { isNetworkError } from "../src/providers/retry.js";

function streamOf(chunks: readonly string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  let index = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      const chunk = chunks[index++];
      if (chunk !== undefined) controller.enqueue(encoder.encode(chunk));
      else controller.close();
    },
  });
}

const data = (event: unknown): string => `data: ${JSON.stringify(event)}\n\n`;

test("Anthropic: processa il terminale nella tail senza newline", async () => {
  const turn = await parseAnthropicStream(streamOf([
    data({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "fatto" } }),
    `data: ${JSON.stringify({ type: "message_delta", delta: { stop_reason: "end_turn" } })}`,
  ]));
  assert.equal(turn.text, "fatto");
  assert.equal(turn.stopReason, "end");
});

test("Anthropic: EOF dopo testo parziale fallisce senza retry o tool eseguibili", async () => {
  const deltas: string[] = [];
  const turn = await parseAnthropicStream(streamOf([
    data({ type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "t1", name: "write_file", input: { path: "a" } } }),
    data({ type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "parziale" } }),
  ]), (chunk) => deltas.push(chunk));
  assert.deepEqual(deltas, ["parziale"]);
  assert.equal(turn.stopReason, "error");
  assert.match(turn.text, /EOF prematuro/);
  assert.equal(isNetworkError(turn.text), false);
  assert.deepEqual(turn.toolCalls, []);
});

test("Anthropic: EOF prima del testo e' un errore di rete ritentabile", async () => {
  const turn = await parseAnthropicStream(streamOf([data({ type: "message_start", message: {} })]));
  assert.equal(turn.stopReason, "error");
  assert.equal(isNetworkError(turn.text), true);
  assert.deepEqual(turn.toolCalls, []);
});

test("Anthropic: un evento error prevale sulle tool call accumulate", async () => {
  const turn = await parseAnthropicStream(streamOf([
    data({ type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "t2", name: "bash", input: { command: "x" } } }),
    data({ type: "error", error: { type: "overloaded_error", message: "capacity exhausted" } }),
  ]));
  assert.equal(turn.stopReason, "error");
  assert.match(turn.text, /overloaded_error/);
  assert.match(turn.text, /capacity exhausted/);
  assert.deepEqual(turn.toolCalls, []);
});

test("OpenAI-compatible: [DONE] nella tail e' un terminale valido", async () => {
  const turn = await parseCompatStream(streamOf([
    data({ choices: [{ delta: { content: "ok" }, finish_reason: null }] }),
    "data: [DONE]",
  ]));
  assert.equal(turn.text, "ok");
  assert.equal(turn.stopReason, "end");
});

test("OpenAI-compatible: espone i delta nativi degli argomenti tool senza attendere il JSON completo", async () => {
  const deltas: Array<{ id: string; name: string; index: number; delta: string }> = [];
  const turn = await parseCompatStream(streamOf([
    data({ choices: [{ delta: { tool_calls: [{ index: 0, id: "rac-1", function: {
      name: "computer_batch", arguments: '{"reactive_stream":"ACTION 7',
    } }] }, finish_reason: null }] }),
    data({ choices: [{ delta: { tool_calls: [{ index: 0, function: {
      arguments: ' ttl=250\\n0 0 0 ; _ ; _ ; _ ; _ ; _ ; _ ;\\nEND"}',
    } }] }, finish_reason: "tool_calls" }] }),
  ]), undefined, undefined, undefined, (event) => deltas.push(event));
  assert.equal(turn.toolCalls[0]?.name, "computer_batch");
  assert.equal(deltas.length, 2);
  assert.equal(deltas[0]?.id, "rac-1");
  assert.equal(deltas[0]?.name, "computer_batch");
  assert.match(deltas.map((event) => event.delta).join(""), /reactive_stream/);
});

test("OpenAI-compatible: EOF dopo testo parziale fallisce senza retry o tool", async () => {
  const turn = await parseCompatStream(streamOf([
    data({ choices: [{ delta: { content: "meta", tool_calls: [{ index: 0, id: "c1", function: { name: "write_file", arguments: "{}" } }] }, finish_reason: null }] }),
  ]));
  assert.equal(turn.stopReason, "error");
  assert.match(turn.text, /EOF prematuro/);
  assert.equal(isNetworkError(turn.text), false);
  assert.deepEqual(turn.toolCalls, []);
});

test("OpenAI-compatible: EOF prima del testo e' ritentabile", async () => {
  const turn = await parseCompatStream(streamOf([data({ choices: [] })]));
  assert.equal(turn.stopReason, "error");
  assert.equal(isNetworkError(turn.text), true);
});

test("OpenAI-compatible: error provider non viene sovrascritto da tool_use", async () => {
  const turn = await parseCompatStream(streamOf([
    data({ choices: [{ delta: { tool_calls: [{ index: 0, id: "c2", function: { name: "bash", arguments: "{}" } }] }, finish_reason: null }] }),
    data({ error: { code: 503, type: "server_error", message: "backend unavailable" } }),
  ]));
  assert.equal(turn.stopReason, "error");
  assert.match(turn.text, /backend unavailable/);
  assert.deepEqual(turn.toolCalls, []);
});

test("OpenAI-compatible: max_tokens resta prioritario rispetto alle tool call", async () => {
  const turn = await parseCompatStream(streamOf([
    data({ choices: [{ delta: { tool_calls: [{ index: 0, id: "c3", function: { name: "write_file", arguments: "{\"path\":" } }] }, finish_reason: "length" }] }),
  ]));
  assert.equal(turn.stopReason, "max_tokens");
  assert.equal(turn.toolCalls.length, 1);
  assert.ok((turn.toolCalls[0]?.inputTruncatedChars ?? 0) > 0);
});

test("ChatGPT Responses: processa response.completed nella tail senza newline", async () => {
  const turn = await parseResponsesStream(streamOf([
    data({ type: "response.output_text.delta", delta: "completo" }),
    `data: ${JSON.stringify({ type: "response.completed", response: { status: "completed" } })}`,
  ]));
  assert.equal(turn.text, "completo");
  assert.equal(turn.stopReason, "end");
});

test("ChatGPT Responses: inoltra i delta function_call nativi con nome e indice", async () => {
  const deltas: Array<{ id: string; name: string; index: number; delta: string }> = [];
  const args = '{"reactive_stream":"ACTION 8 ttl=250\\n0 0 0 ; _ ; _ ; _ ; _ ; _ ; _ ;\\nEND"}';
  const turn = await parseResponsesStream(streamOf([
    data({ type: "response.output_item.added", output_index: 0,
      item: { type: "function_call", id: "item-1", call_id: "call-8", name: "computer_batch" } }),
    data({ type: "response.function_call_arguments.delta", output_index: 0,
      item_id: "item-1", delta: args.slice(0, 30) }),
    data({ type: "response.function_call_arguments.delta", output_index: 0,
      item_id: "item-1", delta: args.slice(30) }),
    data({ type: "response.output_item.done", output_index: 0,
      item: { type: "function_call", id: "item-1", call_id: "call-8", name: "computer_batch", arguments: args } }),
    data({ type: "response.completed", response: { status: "completed" } }),
  ]), undefined, (event) => deltas.push(event));
  assert.equal(turn.toolCalls[0]?.name, "computer_batch");
  assert.equal(deltas[0]?.id, "call-8");
  assert.equal(deltas[0]?.name, "computer_batch");
  assert.equal(deltas.slice(1).map((event) => event.delta).join(""), args);
});

test("ChatGPT Responses: max_output_tokens e' un terminale valido e prioritario", async () => {
  const turn = await parseResponsesStream(streamOf([
    data({ type: "response.output_item.done", item: { type: "function_call", call_id: "fc1", name: "write_file", arguments: "{\"path\":" } }),
    data({ type: "response.incomplete", response: { status: "incomplete", incomplete_details: { reason: "max_output_tokens" } } }),
  ]));
  assert.equal(turn.stopReason, "max_tokens");
  assert.equal(turn.toolCalls.length, 1);
  assert.ok((turn.toolCalls[0]?.inputTruncatedChars ?? 0) > 0);
});

test("ChatGPT Responses: EOF dopo testo parziale fallisce senza retry", async () => {
  const turn = await parseResponsesStream(streamOf([
    data({ type: "response.output_text.delta", delta: "parziale" }),
  ]));
  assert.equal(turn.stopReason, "error");
  assert.match(turn.text, /EOF prematuro/);
  assert.equal(isNetworkError(turn.text), false);
  assert.deepEqual(turn.toolCalls, []);
});

test("ChatGPT Responses: response.failed prevale sulle tool call accumulate", async () => {
  const turn = await parseResponsesStream(streamOf([
    data({ type: "response.output_item.done", item: { type: "function_call", call_id: "fc2", name: "bash", arguments: "{}" } }),
    data({ type: "response.failed", response: { status: "failed", error: { code: "server_error", message: "upstream failed" } } }),
  ]));
  assert.equal(turn.stopReason, "error");
  assert.match(turn.text, /upstream failed/);
  assert.deepEqual(turn.toolCalls, []);
});

test("ChatGPT Responses: [DONE] senza response.completed non maschera l'EOF", async () => {
  const turn = await parseResponsesStream(streamOf(["data: [DONE]"]));
  assert.equal(turn.stopReason, "error");
  assert.equal(isNetworkError(turn.text), true);
});

test("explicit provider refusals retain metadata and discard executable tool calls", async () => {
  const anthropic = await parseAnthropicStream(streamOf([
    data({ type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "no", name: "bash", input: { command: "touch nope" } } }),
    data({ type: "message_delta", delta: { stop_reason: "refusal" } }),
  ]));
  assert.equal(anthropic.stopReason, "end"); assert.deepEqual(anthropic.refusal, { reason: "refusal" }); assert.deepEqual(anthropic.toolCalls, []);
  const deltas: string[] = [];
  const compat = await parseCompatStream(streamOf([
    data({ choices: [{ delta: { refusal: "Cannot help" }, finish_reason: null }] }),
    data({ choices: [{ delta: {}, finish_reason: "stop" }] }),
  ]), text => deltas.push(text));
  assert.equal(compat.text, "Cannot help"); assert.deepEqual(deltas, ["Cannot help"]);
  assert.deepEqual(compat.refusal, { reason: "refusal" }); assert.equal(compat.stopReason, "end");
  const filtered = await parseCompatStream(streamOf([data({ choices: [{ delta: {}, finish_reason: "content_filter" }] })]));
  assert.deepEqual(filtered.refusal, { reason: "content_filter" }); assert.equal(filtered.stopReason, "error");
  const responses = await parseResponsesStream(streamOf([
    data({ type: "response.refusal.delta", delta: "Cannot help" }),
    data({ type: "response.completed", response: { status: "completed" } }),
  ]));
  assert.equal(responses.text, "Cannot help"); assert.deepEqual(responses.refusal, { reason: "refusal" }); assert.equal(responses.stopReason, "end");
});

test("native SSE heartbeats report transport activity without reporting generated output", async () => {
  const text: string[] = [], transport: Array<{ phase: string; bytes?: number }> = [];
  await parseAnthropicStream(streamOf([
    data({ type: "ping" }), data({ type: "message_delta", delta: { stop_reason: "end_turn" } }),
  ]), delta => text.push(delta), undefined, undefined, undefined, "", undefined, event => transport.push(event));
  assert.deepEqual(text, []);
  assert.equal(transport[0]?.phase, "connected");
  assert.equal(transport.filter(event => event.phase === "data").length, 2);
  assert.ok(transport.filter(event => event.phase === "data").every(event => event.bytes! > 0));
  transport.length = 0;
  await parseCompatStream(streamOf([": heartbeat\n\n", "data: [DONE]\n\n"]), undefined, undefined, undefined, undefined, event => transport.push(event));
  assert.equal(transport[0]?.phase, "connected");
  assert.equal(transport.filter(event => event.phase === "data").length, 2);
});
