import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createToolExecutor } from "../src/core/tool-executor.js";
import { projectToolResult } from "../src/core/tool-artifacts.js";
import { ToolOutputStore } from "../src/core/tool-result-store.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { toolInvokeTool, outputPageTool } from "../src/tools/builtin.js";
import { runProgramTool, disposeProgramKernels } from "../src/tools/program.js";
import { paginate } from "../src/tools/pagination.js";
import { RequestBudget } from "../src/core/request-plan.js";
import { maxOutputFor } from "../src/core/model-limits.js";
import type { CompletionRequest, ToolContext, ToolResultPart } from "../src/core/types.js";

after(disposeProgramKernels);

function fixture() {
  const directory = mkdtempSync(join(tmpdir(), "talos-contract-"));
  const tools = new ToolRegistry();
  for (const tool of [toolInvokeTool, runProgramTool, outputPageTool]) tools.register(tool);
  const ctx: ToolContext = { cwd: directory, sessionDir: directory, sessionId: "main",
    confirm: async () => true, signal: new AbortController().signal, tools };
  const store = ToolOutputStore.open(directory, "main");
  return { directory, tools, ctx, store };
}
const call = (name: string, input = {}, id = name) => ({ type: "tool_call" as const, name, input, id });
const compression = { enabled: true, minChars: 100, targetChars: 400 };

test("direct, invoke and program calls share gates, errors and rich results", async () => {
  const { tools, ctx, store } = fixture();
  const data = { rows: Array.from({ length: 300 }, (_, id) => ({ id, value: "value-" + id })), next_cursor: 300 };
  const raw = JSON.stringify(data, null, 2);
  let executions = 0;
  tools.register({ name: "data", description: "fixture", schema: {}, handler: async () => {
    executions++; return { content: [{ type: "text", text: raw }, { type: "image", mimeType: "image/png", data: "YWJj" }], structuredContent: data };
  } });
  tools.register({ name: "broken", description: "fixture", schema: {}, handler: async () => { throw new Error("expected-failure"); } });
  tools.register({ name: "denied", description: "fixture", schema: {}, handler: async () => { executions++; return "must not execute"; } });
  const visited: string[] = [];
  const execute = createToolExecutor(ctx, {
    before: async (request) => { visited.push(request.name); return request.name === "denied" ? { block: true } : undefined; },
    finalize: (request, result) => projectToolResult(result, request.name, store, 1, compression),
  });
  const direct = await execute(call("data"));
  assert.deepEqual(direct.structuredContent, data);
  assert.equal(direct.media?.length, 1);
  assert.equal(store.text(store.byCallId("data")!.id), raw);
  assert.deepEqual(ToolOutputStore.open(ctx.sessionDir!, "main").result(store.byCallId("data")!.id)?.structuredContent, data);
  assert.equal((await execute(call("tool_invoke", { name: "broken", args: {} }, "invoke-error"))).isError, true);
  assert.equal((await execute(call("tool_invoke", { name: "denied", args: {} }, "invoke-denied"))).isError, true);
  const program = await execute(call("run_program", { code:
    "const raw = JSON.parse(await tools.data({})); const rich = await tools.$result('data', {}); "
    + "const error = await tools.$result('broken', {}); const blocked = await tools.$result('denied', {}); "
    + "return [raw.rows.length, raw.next_cursor, rich.structuredContent.rows.length, rich.content[1].type, error.isError, blocked.isError].join('|')" }));
  assert.equal(program.isError, false, program.output);
  assert.match(program.output, /300\|300\|300\|image\|true\|true/);
  assert.equal(executions, 3);
  assert.equal(visited.filter((name) => name === "denied").length, 2);
});

test("nested program timeout cancels parent-side handlers through the shared executor", async () => {
  const { tools, ctx } = fixture();
  let aborted = false;
  tools.register({ name: "wait_for_abort", description: "fixture", schema: {}, handler: async (_input, nested) => {
    await new Promise<void>((resolve) => {
      nested.signal.addEventListener("abort", () => { aborted = true; resolve(); }, { once: true });
      if (nested.signal.aborted) { aborted = true; resolve(); }
    });
    return "cancelled";
  } });
  const result = await createToolExecutor(ctx)(call("run_program", { code: "await tools.wait_for_abort({})", timeout_s: 1 }));
  assert.equal(result.isError, true);
  assert.equal(aborted, true);
});

test("postprocessing failures retain evidence of an already performed action", async () => {
  const { tools, ctx } = fixture();
  let writes = 0;
  tools.register({ name: "write_fixture", description: "fixture", schema: {}, handler: async () => { writes++; return "scritto: file.ts"; } });
  const result = await createToolExecutor(ctx, { after: async () => { throw new Error("hook failed"); } })(call("write_fixture"));
  assert.equal(writes, 1);
  assert.equal(result.isError, true);
  assert.match(result.output, /scritto: file.ts/);
  assert.match(result.output, /prima di ripeterla/);
});

test("pagination persists before projection, including content past the former 5 MB ceiling", async () => {
  const { ctx, store } = fixture();
  const raw = "A".repeat(5_050_000) + "LAST-NEEDLE";
  const first = paginate(raw, "large file", ctx);
  const id = /output_page id="(tr\d+)"/.exec(first)![1]!;
  assert.equal(store.text(id), raw);
  const result = await createToolExecutor(ctx)(call("output_page", { id, query: "LAST-NEEDLE" }));
  assert.equal(result.isError, false);
  assert.match(result.output, /LAST-NEEDLE/);
  const withoutStore: ToolResultPart = { type: "tool_result", callId: "raw", output: raw };
  assert.equal(projectToolResult(withoutStore, "bash", null, 1, compression).output, raw);
});

test("request admission measures the exact request and preserves automatic model output limits", () => {
  const budget = new RequestBudget();
  const request: CompletionRequest = { model: "claude-sonnet-4", maxTokens: 0, system: "system",
    turnContext: "runtime guard missing from declared blocks", messages: [], tools: [], signal: new AbortController().signal };
  const metadata = { model: request.model, system: "outdated", contextWindow: 200000, turnBlocks: [], reserveTokens: 1000 };
  const first = budget.plan(request, metadata);
  assert.equal(first.request.maxTokens, maxOutputFor(request.model));
  assert.equal(first.ledger.slices.find((slice) => slice.key === "turn")?.tokens! > 0, true);
  budget.observe({ inputTokens: 40_000, cacheReadTokens: 40_000, outputTokens: 1 }, 40_000);
  const calibrated = budget.plan(request, metadata);
  assert.equal(calibrated.calibration, 2);
  assert.equal(calibrated.ledger.admission?.estimatedInputTokens, first.ledger.tokens * 2);
  const full = budget.plan({ ...request, system: "X".repeat(10000) }, { ...metadata, contextWindow: 1024 });
  assert.equal(full.fits, false);
  assert.equal(full.request.maxTokens, 0);
});

test("discovery promotions last through a phase, then return to the configured profile", () => {
  const { tools } = fixture();
  tools.register({ name: "optional", schema: {}, description: "fixture", handler: async () => "ok" }, true);
  tools.enterPhase("task:1");
  tools.promote("optional");
  const current = tools.defs();
  tools.enterPhase("task:1");
  assert.strictEqual(tools.defs(), current);
  tools.enterPhase("task:2");
  assert.equal(tools.defs().some((tool) => tool.name === "optional"), false);
  assert.equal(tools.get("optional")?.name, "optional");
});
