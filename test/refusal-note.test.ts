import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createToolExecutor } from "../src/core/tool-executor.js";
import type { ToolContext } from "../src/core/types.js";
import { hookToolContext } from "../src/hooks/tool-context.js";
import { RpcPermissionBroker } from "../src/rpc/permissions.js";
import { bashTool, writeTool } from "../src/tools/builtin.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { askRefusalNote, refusalOptions } from "../src/tui/refusal-choice.js";

function fixture(confirm: ToolContext["confirm"]) {
  const cwd = mkdtempSync(join(tmpdir(), "talos-refusal-")), tools = new ToolRegistry();
  tools.register(writeTool);
  tools.register(bashTool);
  tools.register({ name: "mcp__lab__scrivi", description: "", schema: { type: "object", properties: {} }, handler: async (_input, ctx) => { if (!await ctx.confirm("mcp", "scrivi")) throw new Error("negato"); return "ok"; } });
  tools.register({ name: "outer", description: "", schema: { type: "object", properties: {} }, handler: async (_input, ctx) => {
    await ctx.invokeTool!({ type: "tool_call", id: "inner", name: "write_file", input: { path: "a.txt", content: "x" } });
    return "finito";
  } });
  const env = { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_CONFIG_DIR: join(cwd, "config"), HOME: cwd } as NodeJS.ProcessEnv;
  const execute = createToolExecutor({ cwd, env, sessionId: cwd, signal: new AbortController().signal, tools, confirm });
  return { write: (path = "a.txt") => execute({ type: "tool_call", id: "same", name: "write_file", input: { path, content: "x" } }), bash: () => execute({ type: "tool_call", id: "b", name: "bash", input: { command: "touch creato.txt" } }), mcp: () => execute({ type: "tool_call", id: "m", name: "mcp__lab__scrivi", input: {} }), outer: () => execute({ type: "tool_call", id: "o", name: "outer", input: {} }) };
}

const refuse = (note: string): ToolContext["confirm"] => async () => { hookToolContext.getStore()?.noteRefusal?.(note); return false; };

test("il testo del rifiuto arriva al modello insieme al risultato", async () => {
  const result = await fixture(refuse("  usa docs/a.txt  ")).write();
  assert.equal(result.isError, true);
  assert.match(result.output, /rifiutata dall'utente\nL'utente ha detto di no e ha scritto cosa fare invece: usa docs\/a\.txt$/);
  assert.match(JSON.stringify(result.content), /usa docs\/a\.txt/);
  assert.doesNotMatch((await fixture(async () => false).write()).output, /cosa fare invece/);
});

test("il testo passa anche attraverso uno strumento che ne chiama un altro", async () => {
  const result = await fixture(refuse("scrivi in inglese")).outer();
  assert.match(result.output, /^finito\n.*scrivi in inglese$/);
});

test("due chiamate insieme con lo stesso id non si scambiano il testo", async () => {
  const f = fixture(async (_action, detail) => { await new Promise(done => setTimeout(done, detail.includes("uno") ? 20 : 1)); hookToolContext.getStore()?.noteRefusal?.(detail.includes("uno") ? "primo" : "secondo"); return false; });
  const [first, second] = await Promise.all([f.write("uno.txt"), f.write("due.txt")]);
  assert.match(first.output, /primo$/); assert.match(second.output, /secondo$/);
});

test("nel terminale la voce c'è solo durante uno strumento; Esc torna alla domanda", async () => {
  assert.deepEqual(refusalOptions(), []);
  const signal = new AbortController().signal, answers = [null, "usa npm"], outcomes: string[] = [];
  const result = await fixture(async () => {
    assert.equal(refusalOptions().length, 1);
    for (let turn = 0; turn < 2; turn++) outcomes.push(await askRefusalNote({ promptInput: async () => answers.shift() ?? null }, signal));
    return false;
  }).write();
  assert.deepEqual(outcomes, ["back", "refused"]);
  assert.match(result.output, /usa npm$/);
});

test("un client RPC può rifiutare con un testo", async () => {
  const broker: RpcPermissionBroker = new RpcPermissionBroker(async () => false, request => { queueMicrotask(() => broker.answer(request.requestId, false, null, "prima fai i test")); });
  broker.setMode("interactive");
  assert.match((await fixture((action, detail, signal) => broker.confirm(action, detail, signal)).write()).output, /prima fai i test$/);
});

test("vale anche per i comandi e per uno strumento che lancia un errore", async () => {
  for (const kind of ["bash", "mcp"] as const) {
    const result = await fixture(refuse("usa make"))[kind]();
    assert.equal(result.isError, true, kind);
    assert.match(result.output, /cosa fare invece: usa make$/, kind);
  }
});
