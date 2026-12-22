import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { OpenAIOAuthProvider } from "../src/providers/openai-oauth.js";
import type { Message } from "../src/core/types.js";

test("OAuth repairs missing results without replay or history mutation and drops orphan outputs", async () => {
  const original = globalThis.fetch;
  const messages: Message[] = [
    { role: "assistant", content: [
      { type: "tool_call", id: "ok", name: "read_file", input: {} },
      { type: "tool_call", id: "missing", name: "write_file", input: {} },
    ] },
    { role: "tool", content: [
      { type: "tool_result", callId: "ok", output: "real output" },
      { type: "tool_result", callId: "orphan", output: "old output" },
      { type: "tool_result", callId: "ok", output: "duplicate" },
    ] },
    { role: "user", content: [{ type: "text", text: "continua" }] },
  ];
  const before = JSON.stringify(messages);
  let requests = 0;
  globalThis.fetch = (async (_url, init) => {
    requests++;
    const body = JSON.parse(String(init?.body));
    const outputs = body.input.filter((p: { type: string }) => p.type === "function_call_output");
    assert.equal(outputs.length, 2);
    assert.equal(outputs[0].output, "real output");
    assert.equal(outputs[1].call_id, "missing");
    assert.match(outputs[1].output, /Outcome unknown/);
    assert.equal(body.input.at(-1).role, "developer");
    return new Response('data: {"type":"response.completed","response":{"status":"completed"}}\n\n');
  }) as typeof fetch;
  try {
    const provider = new OpenAIOAuthProvider({ accessToken: "test", refreshToken: "", expiresAt: 0 }, {});
    await provider.complete({ model: "gpt-5", system: "test", messages, tools: [], maxTokens: 64,
      turnContext: "context", signal: new AbortController().signal });
    assert.equal(requests, 1);
    assert.equal(JSON.stringify(messages), before);
  } finally { globalThis.fetch = original; }
});

test("REPL guards every main turn before reviewer or automatic continuation", () => {
  const source = readFileSync(new URL("../src/tui/repl.ts", import.meta.url), "utf8");
  const drive = source.slice(source.indexOf("async function drive("), source.indexOf("async function runTeamReviewer("));
  assert.match(drive, /event.type === "error" \|\| \(event.type === "turn_end" && event.stopReason === "error"\)/);
  assert.match(drive, /await runTurn\([^\n]+wrappedSink, signal\);\s*if \(turnFailed \|\| signal.aborted\) \{[^]*?return;\n {4}\}/, "the initial turn must stop after an error");
  assert.match(drive, /await runTurn\([^\n]+ prompt, wrappedSink, signal\);\s*return !turnFailed && !signal.aborted;/, "a resumed turn must report its failure");
  assert.ok(drive.indexOf("if (turnFailed || signal.aborted) {") < drive.indexOf("await finishOpenWork("));
});
