import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { clearSessionActionCache, findSessionActions, readSessionAction, sessionActionCacheBytes, sessionActionStats, unwrapToolCall } from "../src/core/session-actions.js";
import { sessionActionsTool } from "../src/tools/session-actions-tool.js";

const node = (ts: number, role: string, content: unknown[]) => JSON.stringify({ id: `n${ts}`, parentId: null, ts, message: { role, content } }) + "\n";
const call = (id: string, name: string, input: unknown) => ({ type: "tool_call", id, name, input });
const result = (callId: string, output: string, isError = false) => ({ type: "tool_result", callId, output, isError });

function fixture(): string {
  const dir = mkdtempSync(join(tmpdir(), "talos-actions-"));
  writeFileSync(join(dir, "s-vecchia.jsonl"),
    node(1, "assistant", [call("c1", "bash", { command: "python3 -c 'print(1)'" })]) +
    node(2, "tool", [result("c1", "1")]));
  utimesSync(join(dir, "s-vecchia.jsonl"), 1000, 1000);
  writeFileSync(join(dir, "s-nuova.jsonl"),
    '{"type":"timing","data":{"event":"tool_call"}}\n' +
    node(10, "user", [{ type: "text", text: "ciao \"tool_call\"" }]) +
    node(11, "assistant", [call("c2", "execute", { mode: "call", tool: "edit_file", args: { path: "src/a.ts" } }), call("c3", "execute", { mode: "program", code: "return 1" })]) +
    node(12, "tool", [result("c2", "stringa non trovata", true), result("c3", "1")]) +
    node(13, "assistant", [call("c4", "bash", { command: "python3 -c 'x'" })]) +
    node(14, "tool", [result("c4", "token sk-ant-api03-" + "a".repeat(90))]) +
    node(15, "assistant", [call("c5", "read_file", { path: "README.md" })]));
  writeFileSync(join(dir, "s-nuova.memory.events.jsonl"), node(20, "assistant", [call("x", "bash", {})]));
  appendFileSync(join(dir, "s-nuova.jsonl"), node(16, "tool", [result("altro", "orfano")]).trimEnd());
  return dir;
}

test("session actions: pairs calls with results, unwraps execute and lists the newest first", () => {
  const dir = fixture();
  const list = findSessionActions(dir);
  assert.deepEqual(list.actions.map((a) => [a.ref, a.tool, a.via ?? "", a.isError, a.pending]), [
    ["s-nuova#c5", "read_file", "", false, true],
    ["s-nuova#c4", "bash", "", false, false],
    ["s-nuova#c2", "edit_file", "execute", true, false],
    ["s-nuova#c3", "program", "execute", false, false],
    ["s-vecchia#c1", "bash", "", false, false],
  ]);
  assert.equal(list.totalSessions, 2);
  assert.deepEqual(list.actions[2]!.input, { path: "src/a.ts" });
  assert.doesNotMatch(list.actions[1]!.output, /a{90}/);
});

test("session actions: filters by tool, text, errors and session, and opens one action by ref", () => {
  const dir = fixture();
  assert.deepEqual(findSessionActions(dir, { search: "python3 -c" }).actions.map((a) => a.ref), ["s-nuova#c4", "s-vecchia#c1"]);
  assert.deepEqual(findSessionActions(dir, { tool: "EDIT_FILE" }).actions.map((a) => a.ref), ["s-nuova#c2"]);
  assert.deepEqual(findSessionActions(dir, { errorsOnly: true }).actions.map((a) => a.ref), ["s-nuova#c2"]);
  assert.deepEqual(findSessionActions(dir, { search: "non trovata" }).actions, []);
  assert.deepEqual(findSessionActions(dir, { search: "non trovata", searchOutput: true }).actions.map((a) => a.ref), ["s-nuova#c2"]);
  assert.deepEqual(findSessionActions(dir, { session: "s-vec" }).actions.map((a) => a.ref), ["s-vecchia#c1"]);
  const limited = findSessionActions(dir, { limit: 2, maxSessions: 1 });
  assert.equal(limited.actions.length, 2);
  assert.equal(readSessionAction(dir, "s-vecchia#c1")?.output, "1");
  assert.equal(readSessionAction(dir, "s-vecchia#manca"), undefined);
  assert.equal(readSessionAction(dir, "../fuori#c1"), undefined);
});

test("session actions: stats count calls and errors per tool, worst first", () => {
  const stats = sessionActionStats(fixture());
  assert.deepEqual(stats.tools.map((row) => [row.tool, row.calls, row.errors, row.pending]), [
    ["edit_file", 1, 1, 0], ["bash", 2, 0, 0], ["program", 1, 0, 0], ["read_file", 1, 0, 1],
  ]);
  assert.deepEqual(unwrapToolCall("execute", { mode: "resolve" }), { tool: "execute", input: { mode: "resolve" } });
});

test("session_actions tool: renders list, stats and detail without leaking secrets", async () => {
  const dir = fixture();
  const ctx = { sessionDir: dir, cwd: dir, signal: new AbortController().signal, confirm: async () => true };
  const run = async (input: Record<string, unknown>) => {
    const out = await sessionActionsTool.handler(input, ctx as never);
    return typeof out === "string" ? out : (out as { output: string }).output;
  };
  assert.match(await run({}), /edit_file \(via execute\) · errore/);
  assert.match(await run({ stats: true }), /edit_file: 1 chiamate, 1 errori \(100%\)/);
  const detail = await run({ ref: "s-nuova#c4" });
  assert.match(detail, /python3 -c 'x'/);
  assert.doesNotMatch(detail, /a{90}/);
  assert.match(await run({ ref: "s-nuova#zzz" }), /azione non trovata/);
  const noSession = await sessionActionsTool.handler({}, { ...ctx, sessionDir: undefined } as never);
  assert.equal((noSession as { isError?: boolean }).isError, true);
});

test("session actions: cached scans follow appends, rewrites and an unterminated last line like a cold scan", () => {
  const dir = fixture();
  const file = join(dir, "s-nuova.jsonl");
  const snapshot = () => ({
    list: findSessionActions(dir, { limit: 200 }),
    stats: sessionActionStats(dir),
    ref: readSessionAction(dir, "s-nuova#c5"),
  });
  const cold = () => { clearSessionActionCache(); const value = snapshot(); clearSessionActionCache(); return value; };
  const same = () => { snapshot(); assert.deepEqual(snapshot(), cold()); };
  same();
  snapshot();
  assert.ok(sessionActionCacheBytes() > 0);
  appendFileSync(file, "\n" + node(17, "tool", [result("c5", "letto")]));
  same();
  assert.equal(readSessionAction(dir, "s-nuova#c5")?.pending, false);
  appendFileSync(file, node(18, "assistant", [call("c6", "grep", { pattern: "x" })]).trimEnd());
  same();
  assert.equal(readSessionAction(dir, "s-nuova#c6")?.pending, true);
  appendFileSync(file, "\n" + node(19, "tool", [result("c6", "trovato", true)]));
  same();
  assert.equal(readSessionAction(dir, "s-nuova#c6")?.isError, true);
  writeFileSync(file, node(30, "assistant", [call("r1", "bash", { command: "ls" })]) + node(31, "tool", [result("r1", "ok")]));
  same();
  assert.deepEqual(findSessionActions(dir, { session: "s-nuova" }).actions.map((a) => a.ref), ["s-nuova#r1"]);
  clearSessionActionCache();
  assert.equal(readSessionAction(dir, "s-nuova#r1")?.output, "ok");
  assert.equal(sessionActionCacheBytes(), 0);
});
