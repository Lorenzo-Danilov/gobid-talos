import { test, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { tmpdir } from "node:os";
import { createToolExecutor } from "../src/core/tool-executor.js";
import type { Tool, ToolContext } from "../src/core/types.js";
import { bashTool, editTool, imageGenerateTool, lsTool, readTool, waitTool, writeTool } from "../src/tools/builtin.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { disposeProgramKernels, runProgramTool } from "../src/tools/program.js";
import { normalizeMcpToolResult, textFromMcpToolResult } from "../src/mcp/protocol.js";

after(() => disposeProgramKernels());

function context(cwd: string, overrides: Partial<ToolContext> = {}): ToolContext {
  const tools = new ToolRegistry();
  for (const tool of [bashTool, editTool, imageGenerateTool, lsTool, readTool, waitTool, writeTool]) tools.register(tool);
  return { cwd, tools, sessionId: crypto.randomUUID(), signal: new AbortController().signal,
    confirm: async () => true, ...overrides };
}

const actions: readonly { tool: Tool; input: Record<string, unknown> }[] = [
  { tool: writeTool, input: { path: "new/file.txt", content: "new" } },
  { tool: writeTool, input: { path: "existing.txt", content: "new", append: true } },
  { tool: editTool, input: { path: "existing.txt", old_string: "old", new_string: "new" } },
  { tool: bashTool, input: { command: "echo new > spawned.txt" } },
  { tool: bashTool, input: { command: "echo new > spawned.txt", background: true } },
  { tool: waitTool, input: { until: "echo new > spawned.txt", attempts: 1 } },
  { tool: imageGenerateTool, input: { prompt: "test", path: "new/image.png" } },
];

for (const action of actions) {
  for (const phase of ["before", "confirm"] as const) {
    test(`${action.tool.name} ${JSON.stringify(action.input)}: abort ${phase} impedisce effetti`, async (t) => {
      const cwd = mkdtempSync(join(tmpdir(), "talos-abort-"));
      t.after(() => rmSync(cwd, { recursive: true, force: true }));
      writeFileSync(join(cwd, "existing.txt"), "old");
      const controller = new AbortController();
      let confirmations = 0;
      let requests = 0;
      const originalFetch = globalThis.fetch;
      globalThis.fetch = (async () => { requests++; throw new Error("fetch non deve partire"); }) as typeof fetch;
      t.after(() => { globalThis.fetch = originalFetch; });
      const previous = process.env["TALOS_OPENAI_API_KEY"];
      process.env["TALOS_OPENAI_API_KEY"] = "test-key";
      t.after(() => {
        if (previous === undefined) delete process.env["TALOS_OPENAI_API_KEY"];
        else process.env["TALOS_OPENAI_API_KEY"] = previous;
      });
      if (phase === "before") controller.abort();
      const ctx = context(cwd, { signal: controller.signal, confirm: async () => {
        confirmations++; controller.abort(); return true;
      } });
      if (phase === "before") {
        const result = await action.tool.handler(action.input, ctx).then(normalizeMcpToolResult, () => ({ isError: true }));
        assert.equal(result.isError, true);
      } else {
        const result = await createToolExecutor(ctx)({ type: "tool_call", id: "cancelled", name: action.tool.name, input: action.input });
        assert.equal(result.isError, true);
      }
      assert.equal(confirmations, phase === "before" ? 0 : 1);
      assert.equal(requests, 0);
      assert.equal(readFileSync(join(cwd, "existing.txt"), "utf8"), "old");
      assert.equal(existsSync(join(cwd, "new")), false);
      assert.equal(existsSync(join(cwd, "spawned.txt")), false);
    });
  }
}

test("image_generate: abort durante decodifica risposta non crea directory o file", async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "talos-image-abort-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const controller = new AbortController();
  const previous = process.env["TALOS_OPENAI_API_KEY"];
  process.env["TALOS_OPENAI_API_KEY"] = "test-key";
  t.after(() => {
    if (previous === undefined) delete process.env["TALOS_OPENAI_API_KEY"];
    else process.env["TALOS_OPENAI_API_KEY"] = previous;
  });
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => ({ ok: true, json: async () => {
    controller.abort(); return { data: [{ b64_json: "aW1hZ2U=" }] };
  } })) as unknown as typeof fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  const result = await createToolExecutor(context(cwd, { signal: controller.signal }))({
    type: "tool_call", id: "image", name: "image_generate", input: { prompt: "test", path: "new/image.png" },
  });
  assert.equal(result.isError, true);
  assert.equal(existsSync(join(cwd, "new")), false);
});

test("executor: errori filesystem, argomenti e rifiuti builtin sono strutturati", async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "talos-errors-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  writeFileSync(join(cwd, "existing.txt"), "old old");
  const cases = [
    { name: "edit_file", input: { path: "missing.txt", old_string: "old", new_string: "new" }, pattern: /ENOENT/ },
    { name: "read_file", input: { path: "missing.txt" }, pattern: /ENOENT/ },
    { name: "list_dir", input: { path: "missing" }, pattern: /ENOENT/ },
    { name: "write_file", input: { path: "new.txt" }, pattern: /content.*mancante/ },
    { name: "edit_file", input: { path: "existing.txt", old_string: "old", new_string: "new" }, pattern: /unica/ },
    { name: "edit_file", input: { path: "existing.txt", old_string: "absent", new_string: "new" }, pattern: /non trovata/ },
    { name: "write_file", input: { path: "new.txt", content: "new" }, pattern: /rifiutata/ },
    { name: "bash", input: { command: "echo unexpected" }, pattern: /rifiutato/ },
  ];
  const execute = createToolExecutor(context(cwd, { confirm: async () => false }));
  for (const [index, row] of cases.entries()) {
    const result = await execute({ type: "tool_call", id: String(index), name: row.name, input: row.input });
    assert.equal(result.isError, true, row.name);
    assert.match(result.output, row.pattern);
    assert.equal(result.content?.[0]?.type, "text");
  }
  assert.equal(existsSync(join(cwd, "new.txt")), false);
});

test("executor: exit nonzero bash e' errore anche con stdout, testo 'errore' valido resta successo", async () => {
  const execute = createToolExecutor(context(tmpdir()));
  const failed = await execute({ type: "tool_call", id: "failed", name: "bash", input: { command: "echo dettagli; exit 7" } });
  assert.equal(failed.isError, true);
  assert.match(failed.output, /dettagli/);
  const success = await execute({ type: "tool_call", id: "success", name: "bash", input: { command: "echo errore: testo valido" } });
  assert.equal(success.isError, false);
  assert.match(success.output, /errore: testo valido/);
});

test("run_program: errori builtin reali lanciati in try/catch e disponibili via $result", async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "talos-program-errors-"));
  t.after(async () => { disposeProgramKernels(); await removeKernelDirectory(cwd); });
  writeFileSync(join(cwd, "valid.txt"), "errore: questo e' contenuto valido");
  const ctx = context(cwd, { confirm: async (name) => name === "run_program" });
  const result = normalizeMcpToolResult(await runProgramTool.handler({ code: `
    const caught = [];
    try { await tools.edit_file({path:'missing.txt', old_string:'old', new_string:'new'}); }
    catch (error) { caught.push(error.message.includes('ENOENT')); }
    try { await tools.write_file({path:'new.txt', content:'new'}); }
    catch (error) { caught.push(error.message.includes('rifiutata')); }
    const raw = await tools.$result('read_file', {path:'missing.txt'});
    const valid = await tools.read_file({path:'valid.txt'});
    return JSON.stringify({caught, structuredError:raw.isError, valid});
  ` }, ctx));
  assert.notEqual(result.isError, true);
  assert.match(textFromMcpToolResult(result), /"caught":\[true,true\]/);
  assert.match(textFromMcpToolResult(result), /"structuredError":true/);
  assert.match(textFromMcpToolResult(result), /contenuto valido/);
  assert.equal(existsSync(join(cwd, "new.txt")), false);
});


for (const name of ["write_file", "edit_file"]) {
  test("run_program: stop con " + name + " in conferma non permette una scrittura tardiva", async (t) => {
    const cwd = mkdtempSync(join(tmpdir(), "talos-nested-abort-"));
    t.after(async () => { disposeProgramKernels(); await removeKernelDirectory(cwd); });
    writeFileSync(join(cwd, "existing.txt"), "old");
    const controller = new AbortController();
    let grant!: (ok: boolean) => void;
    let started!: () => void;
    let settled!: () => void;
    const confirming = new Promise<void>((resolve) => { started = resolve; });
    const nestedDone = new Promise<void>((resolve) => { settled = resolve; });
    const ctx = context(cwd, { signal: controller.signal, confirm: async (tool) => {
      if (tool === "run_program") return true;
      started();
      return new Promise<boolean>((resolve) => { grant = resolve; });
    }, emitToolEvent: (event) => {
      if (event.type === "tool_result") settled();
    } });
    const input = name === "write_file"
      ? { path: "existing.txt", content: "new" }
      : { path: "existing.txt", old_string: "old", new_string: "new" };
    const running = runProgramTool.handler({ code: "return await tools." + name + "(" + JSON.stringify(input) + ")" }, ctx);
    await confirming;
    controller.abort();
    const result = normalizeMcpToolResult(await running);
    assert.equal(result.isError, true);
    grant(true);
    await nestedDone;
    assert.equal(readFileSync(join(cwd, "existing.txt"), "utf8"), "old");
  });
}
async function removeKernelDirectory(path: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try { rmSync(path, { recursive: true, force: true }); return; }
    catch (error) {
      if (attempt >= 30 || !["EBUSY", "EPERM", "ENOTEMPTY"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
}
