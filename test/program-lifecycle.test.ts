import { test, after } from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { disposeProgramKernels, runProgramTool } from "../src/tools/program.js";
import { toolInvokeTool } from "../src/tools/builtin.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { normalizeMcpToolResult, textFromMcpToolResult } from "../src/mcp/protocol.js";
import type { ToolContext } from "../src/core/types.js";

after(() => disposeProgramKernels());
function context(signal: AbortSignal, registry = new ToolRegistry()): ToolContext {
  return { cwd: tmpdir(), sessionId: `lifecycle-${crypto.randomUUID()}`, signal, confirm: async () => true, tools: registry };
}

test("tool_invoke: uno stop precedente non avvia il tool annidato", async () => {
  const controller = new AbortController();
  controller.abort();
  const registry = new ToolRegistry();
  let executed = 0;
  registry.register({ name: "write", description: "test", schema: { type: "object" }, handler: async () => {
    executed++; return "scritto";
  } });
  const result = normalizeMcpToolResult(await toolInvokeTool.handler({ name: "write", args: {} }, context(controller.signal, registry)));
  assert.equal(executed, 0);
  assert.equal(result.isError, true);
});

test("run_program: uno stop precedente non apre conferme o kernel", async () => {
  const controller = new AbortController();
  controller.abort();
  let confirmations = 0;
  const result = normalizeMcpToolResult(await runProgramTool.handler({ code: "return 'eseguito'" }, {
    ...context(controller.signal), confirm: async () => { confirmations++; return true; },
  }));
  assert.equal(confirmations, 0);
  assert.equal(result.isError, true);
  assert.match(textFromMcpToolResult(result), /interrott/);
});

test("run_program: stop durante la conferma impedisce l'avvio", async () => {
  const controller = new AbortController();
  const result = normalizeMcpToolResult(await runProgramTool.handler({ code: "return 'eseguito'" }, {
    ...context(controller.signal), confirm: async () => { controller.abort(); return true; },
  }));
  assert.equal(result.isError, true);
  assert.match(textFromMcpToolResult(result), /interrott/);
  assert.doesNotMatch(textFromMcpToolResult(result), /eseguito/);
});

test("run_program: timeout del kernel annulla anche il tool in corso nel parent", async () => {
  const controller = new AbortController();
  const registry = new ToolRegistry();
  let started = false;
  let cancelled = false;
  registry.register({ name: "wait_for_abort", description: "test", schema: { type: "object" }, handler: async (_input, ctx) => {
    started = true;
    return new Promise<string>((resolve) => {
      ctx.signal.addEventListener("abort", () => { cancelled = true; resolve("annullato"); }, { once: true });
    });
  } });
  const ctx = context(controller.signal, registry);
  try {
    const warmup = normalizeMcpToolResult(await runProgramTool.handler({ code: "return 1", timeout_s: 10 }, ctx));
    assert.notEqual(warmup.isError, true);
    const result = normalizeMcpToolResult(await runProgramTool.handler({ code: "return await tools.wait_for_abort({})", timeout_s: 1 }, ctx));
    assert.equal(started, true);
    assert.equal(result.isError, true);
    assert.match(textFromMcpToolResult(result), /timeout/);
    assert.equal(cancelled, true);
  } finally {
    controller.abort();
  }
});
