import { test } from "node:test";
import assert from "node:assert/strict";
import { parseAnthropicStream } from "../src/providers/anthropic.js";

function sseStream(events: object[]): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  const chunks = events.map((e) => `event: ${(e as { type: string }).type}\ndata: ${JSON.stringify(e)}\n\n`);
  let i = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (i < chunks.length) controller.enqueue(enc.encode(chunks[i++]!));
      else controller.close();
    },
  });
}

test("parseStream: input del tool INLINE in content_block_start (niente input_json_delta)", async () => {
  const turn = await parseAnthropicStream(sseStream([
    { type: "message_start", message: {} },
    { type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "t1", name: "write_file", input: { path: "a.html", content: "<h1>ciao</h1>" } } },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: "tool_use" } },
    { type: "message_stop" },
  ]));
  assert.equal(turn.toolCalls.length, 1);
  assert.equal(turn.toolCalls[0]?.name, "write_file");
  assert.equal(turn.toolCalls[0]?.input["path"], "a.html");
  assert.equal(turn.toolCalls[0]?.input["content"], "<h1>ciao</h1>");
});

test("parseStream: input streammato via input_json_delta resta supportato", async () => {
  const deltas: Array<{ id: string; name: string; index: number; delta: string }> = [];
  const turn = await parseAnthropicStream(sseStream([
    { type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "t2", name: "write_file", input: {} } },
    { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: '{"path":"b.txt",' } },
    { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: '"content":"x"}' } },
    { type: "message_delta", delta: { stop_reason: "tool_use" } },
  ]), undefined, undefined, undefined, (event) => deltas.push(event));
  assert.equal(turn.toolCalls[0]?.input["path"], "b.txt");
  assert.equal(turn.toolCalls[0]?.input["content"], "x");
  assert.deepEqual(deltas, [
    { id: "t2", name: "write_file", index: 0, delta: "" },
    { id: "t2", name: "write_file", index: 0, delta: '{"path":"b.txt",' },
    { id: "t2", name: "write_file", index: 0, delta: '"content":"x"}' },
  ]);
});

test("parseStream: delta troncato ripiega sul seed inline", async () => {
  const turn = await parseAnthropicStream(sseStream([
    { type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "t3", name: "write_file", input: { path: "c.txt", content: "ok" } } },
    { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: '{"path":"c.txt","content":"o' } },
    { type: "message_delta", delta: { stop_reason: "max_tokens" } },
  ]));
  assert.equal(turn.toolCalls[0]?.input["path"], "c.txt");
  assert.equal(turn.toolCalls[0]?.input["content"], "ok");
});
