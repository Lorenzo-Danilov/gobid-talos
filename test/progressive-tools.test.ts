import { test } from "node:test";
import assert from "node:assert/strict";
import { ProgressiveTools } from "../src/core/progressive-tools.js";
import type { ToolCallPart } from "../src/core/types.js";
import { parseAnthropicStream } from "../src/providers/anthropic.js";
const call = (id: string, name = "write_file"): ToolCallPart => ({ type: "tool_call", id, name, input: { path: "a", content: id } });

test("complete writes start before the provider finishes, stay ordered and are reused", async () => {
  const effects: string[] = [], events: string[] = [];
  const early = new ProgressiveTools(async c => { effects.push(c.id); return { type: "tool_result", callId: c.id, output: c.id }; }, r => events.push(r.callId));
  early.ready(call("a")); early.ready(call("b"));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(effects, ["a", "b"]);
  await early.settle();
  assert.equal(early.result(call("a"))?.output, "a");
  assert.deepEqual(events, ["a", "b"]);
  assert.throws(() => early.result({ ...call("a"), input: { path: "different" } }), /differisce/);
  assert.equal(early.journal().results.length, 2);
});

test("an intervening command prevents later writes overtaking it; partial input never executes", async () => {
  const effects: string[] = [];
  const early = new ProgressiveTools(async c => { effects.push(c.id); return { type: "tool_result", callId: c.id, output: "ok" }; }, () => {});
  early.ready(call("a")); early.ready(call("cmd", "bash")); early.ready(call("b"));
  await early.settle(); assert.deepEqual(effects, ["a"]);
  early.ready(call("late")); assert.equal(early.has("late"), false);
});

test("Anthropic only announces valid closed tool blocks, before the response terminates", async () => {
  const encoder = new TextEncoder();
  let stream!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({ start(c) { stream = c; } });
  const emit = (event: unknown) => stream.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
  const ready: ToolCallPart[] = [];
  const pending = parseAnthropicStream(body, undefined, undefined, undefined, undefined, "", c => ready.push(c));
  emit({ type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "a", name: "write_file", input: {} } });
  emit({ type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: '{"path":"a","content":"done"}' } });
  await new Promise(resolve => setImmediate(resolve)); assert.equal(ready.length, 0);
  emit({ type: "content_block_stop", index: 0 });
  await new Promise(resolve => setImmediate(resolve)); assert.equal(ready.length, 1);
  emit({ type: "message_delta", delta: { stop_reason: "tool_use" } }); stream.close();
  assert.deepEqual((await pending).toolCalls, ready);
});

test("agent executes before provider completion, records interrupted effects and never repeats writes", async t => {
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const { ToolRegistry } = await import("../src/tools/registry.js");
  const { runTurn } = await import("../src/core/agent.js");
  const { Session } = await import("../src/core/session.js");
  const { buildConfig } = await import("../src/core/config.js");
  for (const outcome of ["success", "error", "throw", "denied"] as const) {
    const root = mkdtempSync(join(tmpdir(), "talos-progressive-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const env = { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_CONFIG_DIR: join(root, "config"), TALOS_COMPACTION: "0", TALOS_AUTO_TITLE: "0", TALOS_MAX_COMPLETION_REPAIRS: "0" };
    const config = { ...buildConfig({ cwd: root, env }), permMode: "bypassPermissions" as const };
    const session = Session.create(config.sessionDir, "owner"), tools = new ToolRegistry();
    let effects = 0, turns = 0, delivered!: () => void;
    const firstResult = new Promise<void>(resolve => { delivered = resolve; });
    tools.register({ name: "write_file", description: "Write", schema: { type: "object" }, handler: async () => { effects++; return "written"; } });
    const controller = new AbortController();
    t.after(() => controller.abort());
    const first = call("file");
    const work = runTurn({ config, session, tools, env, confirm: async () => true,
      ...(outcome === "denied" ? { guardToolCall: () => { throw new Error("denied"); } } : {}),
      provider: { id: "fake", models: [], complete: async req => {
        if (++turns > 1) return { text: "Done", toolCalls: [], stopReason: "end" };
        assert.ok(req.onToolReady);
        req.onToolReady(first);
        await firstResult;
        assert.equal(effects, outcome === "denied" ? 0 : 1, "effect visible while provider is still running");
        if (outcome === "throw") throw new Error("connection reset");
        return { text: outcome === "error" ? "network error" : "", toolCalls: outcome === "error" ? [] : [first], stopReason: outcome === "error" ? "error" : "tool_use" };
      } },
    }, "Write a file", event => { if (event.type === "tool_result") delivered(); }, controller.signal);
    const timeout = setTimeout(() => controller.abort(), 3000);
    try {
      if (outcome === "throw") await assert.rejects(work, /connection reset/);
      else await work;
    } finally { clearTimeout(timeout); }
    assert.equal(effects, outcome === "denied" ? 0 : 1);
    const history = session.history().flatMap(message => message.content);
    assert.equal(history.filter(part => part.type === "tool_call" && part.id === first.id).length, 1, outcome);
    assert.equal(history.filter(part => part.type === "tool_result" && part.callId === first.id).length, 1, outcome);
  }
});

test("interleaved native blocks retain tool order and malformed input cannot unlock later writes", async () => {
  for (const malformed of [false, true]) {
    const events = [
      { type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "first", name: "write_file", input: {} } },
      { type: "content_block_start", index: 1, content_block: { type: "tool_use", id: "second", name: "write_file", input: { path: "b", content: "ok" } } },
      { type: "content_block_stop", index: 1 },
      { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: malformed ? '{"path":' : '{"path":"a","content":"ok"}' } },
      { type: "content_block_stop", index: 0 },
      { type: "message_delta", delta: { stop_reason: "tool_use" } },
    ];
    const encoder = new TextEncoder();
    const ready: string[] = [];
    await parseAnthropicStream(new ReadableStream({ start(c) { for (const event of events) c.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`)); c.close(); } }),
      undefined, undefined, undefined, undefined, "", c => ready.push(c.id));
    assert.deepEqual(ready, malformed ? [] : ["first", "second"]);
  }
});
