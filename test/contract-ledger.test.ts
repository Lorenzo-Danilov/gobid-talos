import test, { after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createToolRegistry } from "../src/core/bootstrap.js";
import { createToolExecutor } from "../src/core/tool-executor.js";
import { disposeProgramKernels } from "../src/tools/program.js";
import type { Tool, ToolContext } from "../src/core/types.js";

after(disposeProgramKernels);
const call = (name: string, input: Record<string, unknown> = {}) => ({ type: "tool_call" as const, name, input, id: crypto.randomUUID() });
const fake = (name: string, extras: Partial<Tool> = {}): Tool => ({ name, description: name,
  schema: { type: "object", properties: {} }, handler: async () => "ok", ...extras } as Tool);

function host(sessionDir: string, effects: { writes: number }) {
  const cwd = mkdtempSync(join(tmpdir(), "talos-ledger-cwd-"));
  const tools = createToolRegistry({});
  tools.register(fake("write", { handler: async () => { effects.writes++; return "written"; } }));
  const ctx: ToolContext = { cwd, tools, sessionId: "s", sessionDir, signal: new AbortController().signal, confirm: async () => true };
  const exec = createToolExecutor(ctx);
  const resolved = async () => JSON.parse((await exec(call("resolve", { names: ["write"] }))).output).revision as string;
  const operation = (revision: string, tool = "write") => exec(call("execute", { mode: "call", revision, tool, args: {} }));
  const program = (revision: string, code: string) => exec(call("execute", { mode: "program", revision, code, timeout_s: 3 }));
  return { tools, resolved, operation, program };
}

test("a resolved revision stays valid while that tool's contract is unchanged", async () => {
  const effects = { writes: 0 };
  const h = host(mkdtempSync(join(tmpdir(), "talos-ledger-")), effects);
  const revision = await h.resolved();
  h.tools.register(fake("unrelated"));
  assert.notEqual(h.tools.revision, revision);
  assert.equal((await h.operation(revision)).isError, false);
  assert.equal((await h.program(revision, "return await tools.write({});")).isError, false);
  assert.equal(effects.writes, 2);
});

test("a changed contract or a replaced handler is still refused before effects", async () => {
  const effects = { writes: 0 };
  const h = host(mkdtempSync(join(tmpdir(), "talos-ledger-")), effects);
  const revision = await h.resolved();
  h.tools.register(fake("write", { handler: async () => { effects.writes++; return "same schema, new handler"; } }));
  const replaced = await h.operation(revision);
  assert.equal(replaced.isError, true); assert.match(replaced.output, /stale_contract/);
  const again = await h.resolved();
  h.tools.register(fake("write", { description: "writes differently", handler: async () => { effects.writes++; return "x"; } }));
  assert.match((await h.operation(again)).output, /stale_contract/);
  const inside = await h.program(again, "return await tools.write({});");
  assert.equal(inside.isError, true); assert.match(inside.output, /stale_contract/);
  assert.equal(effects.writes, 0);
  assert.match((await h.operation("never-issued")).output, /stale_contract/);
});

test("after a restart the same conversation keeps using its revision for unchanged tools", async () => {
  const sessionDir = mkdtempSync(join(tmpdir(), "talos-ledger-"));
  const effects = { writes: 0 };
  const before = host(sessionDir, effects);
  const revision = await before.resolved();
  const restarted = host(sessionDir, effects);
  assert.notEqual(restarted.tools.revision, revision);
  assert.equal((await restarted.operation(revision)).isError, false);
  assert.equal(effects.writes, 1);
  const elsewhere = host(mkdtempSync(join(tmpdir(), "talos-ledger-other-")), effects);
  assert.match((await elsewhere.operation(revision)).output, /stale_contract/);
});
