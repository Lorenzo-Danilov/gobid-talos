import test, { after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BackgroundManager } from "../src/core/background.js";
import { Session } from "../src/core/session.js";
import { ToolOutputStore } from "../src/core/tool-result-store.js";
import { bashTool } from "../src/tools/builtin.js";
import { runProgramTool, disposeProgramKernels } from "../src/tools/program.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { normalizeMcpToolResult, textFromMcpToolResult } from "../src/mcp/protocol.js";
import type { Message, ToolContext } from "../src/core/types.js";

const directories: string[] = [];
const directory = () => { const dir = mkdtempSync(join(tmpdir(), "talos-seven-bugs-")); directories.push(dir); return dir; };
after(async () => { disposeProgramKernels(); for (const dir of directories) await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); });
const context = (tools = new ToolRegistry()): ToolContext => ({
  cwd: tmpdir(), sessionId: crypto.randomUUID(), tools, signal: new AbortController().signal, confirm: async () => true,
});
const message = (text: string): Message => ({ role: "user", content: [{ type: "text", text }] });
const program = async (code: string, ctx: ToolContext) => normalizeMcpToolResult(await runProgramTool.handler({ code }, ctx));

test("program: delayed work from a finished invocation cannot dispatch tools or log into the next one", async () => {
  const tools = new ToolRegistry();
  let effects = 0;
  tools.register({ name: "effect", description: "test", schema: { type: "object" }, handler: async () => { effects++; return "done"; } });
  const ctx = context(tools);
  const first = await program("state.gate = new Promise(resolve => { state.release = resolve; }); "
    + "state.late = state.gate.then(async () => { console.log('STALE-LOG'); try { await tools.effect({}); } catch {} }); return 'ready';", ctx);
  assert.notEqual(first.isError, true);
  const next = await program("state.release(); await state.late; return 'current';", ctx);
  assert.notEqual(next.isError, true);
  assert.equal(effects, 0, "unawaited work must not inherit the next invocation's tool context");
  assert.doesNotMatch(textFromMcpToolResult(next), /STALE-LOG/);
});

test("program: one oversized log line cannot bypass the output budget", async () => {
  const result = await program("console.log('x'.repeat(200000)); return 'done';", context());
  assert.notEqual(result.isError, true);
  const output = textFromMcpToolResult(result);
  assert.ok(output.length < 21000, `output budget exceeded: ${output.length}`);
  assert.match(output, /log troncat/);
});

test("bash: split UTF-8 bytes on stdout and stderr preserve the original text", async () => {
  const result = normalizeMcpToolResult(await bashTool.handler({ command:
    'node -e "process.stdout.write(Buffer.from([226]));setTimeout(function(){process.stdout.write(Buffer.from([130,172]));process.stderr.write(Buffer.from([195]));setTimeout(function(){process.stderr.write(Buffer.from([169]));},60);},60);"',
  }, context()));
  assert.notEqual(result.isError, true);
  const output = textFromMcpToolResult(result);
  assert.match(output, /\u20ac/);
  assert.match(output, /\u00e9/);
  assert.doesNotMatch(output, /\ufffd/);
});

test("background: a long-running task is retained when it finishes after newer tasks", () => {
  const manager = new BackgroundManager();
  const slow = manager.createTask("slow"); manager.markDetached(slow.id);
  for (let i = 0; i < 20; i++) {
    const fast = manager.createTask("fast"); manager.markDetached(fast.id); manager.finishTask(fast.id, "done", 0);
  }
  manager.appendOutput(slow.id, "final result");
  manager.finishTask(slow.id, "done", 0);
  assert.equal(manager.get(slow.id)?.output, "final result");
  assert.equal(manager.list().length, 20);
});

test("tool archive: different call IDs must not collide after punctuation replacement or truncation", () => {
  const dir = directory();
  const store = ToolOutputStore.open(dir, "session");
  const ids = ["call:a", "call_a", "x".repeat(120) + "a", "x".repeat(120) + "b", "constructor", "__proto__"];
  const entries = ids.map((id, i) => store.put(id, "test", `output-${i}`));
  assert.equal(new Set(entries.map(entry => entry?.id)).size, ids.length);
  for (const [i, id] of ids.entries()) assert.equal(store.text(store.byCallId(id)!.id), `output-${i}`);
  const reopened = ToolOutputStore.open(dir, "session");
  for (const [i, id] of ids.entries()) assert.equal(reopened.text(reopened.byCallId(id)!.id), `output-${i}`);
  assert.equal(reopened.alias("alias:a", entries[0]!.id)?.id, entries[0]!.id);
  assert.equal(reopened.alias("alias_a", entries[1]!.id)?.id, entries[1]!.id);
});

test("program: saved helper functions use the current invocation's tools and data", async () => {
  const tools = new ToolRegistry();
  tools.register({ name: "echo", description: "test", schema: { type: "object" }, handler: async input => String(input["text"]) });
  const ctx = context(tools);
  await program("state.helper = () => tools.echo({text: tools.$data.value});", ctx);
  const result = normalizeMcpToolResult(await runProgramTool.handler({ code: "return await state.helper();", data: { value: "current payload" } }, ctx));
  assert.notEqual(result.isError, true);
  assert.match(textFromMcpToolResult(result), /current payload/);
});

test("session: automatically created chats in the same millisecond remain separate", t => {
  const dir = directory();
  const realNow = Date.now;
  t.after(() => { Date.now = realNow; });
  Date.now = () => 123456789;
  const first = Session.create(dir);
  const second = Session.create(dir);
  assert.notEqual(first.id, second.id);
  first.append(message("first")); second.append(message("second"));
  assert.deepEqual(Session.load(dir, first.id).history(), [message("first")]);
  assert.deepEqual(Session.load(dir, second.id).history(), [message("second")]);
});

test("session: branch checkout survives a restart before another message is appended", () => {
  const dir = directory();
  const session = Session.create(dir, "branch");
  const root = session.append(message("root"));
  const abandoned = session.append(message("abandoned"));
  session.checkout(root.id);
  const loaded = Session.load(dir, session.id);
  assert.equal(loaded.head, root.id);
  assert.equal(loaded.name, null);
  assert.deepEqual(loaded.history(), [message("root")]);
  loaded.append(message("new branch"));
  const resumed = Session.load(dir, session.id);
  assert.deepEqual(resumed.history(), [message("root"), message("new branch")]);
  assert.ok(resumed.tree().some(node => node.id === abandoned.id), "the previous branch must be preserved");
  resumed.setName("named branch");
  resumed.checkout(root.id);
  const named = Session.load(dir, session.id);
  assert.equal(named.name, "named branch");
  assert.equal(named.head, root.id);
});
