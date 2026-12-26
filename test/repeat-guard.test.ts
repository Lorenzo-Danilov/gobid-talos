import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RepeatGuard, repeatLimit } from "../src/core/repeat-guard.js";
import { runTurn, type AgentDeps } from "../src/core/agent.js";
import { buildConfig } from "../src/core/config.js";
import { Session } from "../src/core/session.js";
import { createToolRegistry } from "../src/core/bootstrap.js";
import { disposeProgramKernels } from "../src/tools/program.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { runtimeFailure } from "../src/tui/runtime-failure-card.js";
import type { AgentEvent, CompletionRequest, ModelTurn, Provider, ToolCallPart, ToolResultPart } from "../src/core/types.js";

after(disposeProgramKernels);
let ids = 0;
const call = (name: string, input: Record<string, unknown> = {}): ToolCallPart => ({ type: "tool_call", id: `c${++ids}`, name, input });
const result = (of: ToolCallPart, output: string, isError = false): ToolResultPart => ({ type: "tool_result", callId: of.id, output, ...(isError ? { isError } : {}) });
const repeat = (guard: RepeatGuard, times: number, round: (index: number) => readonly [ToolCallPart, ToolResultPart], interrupted = false) =>
  Array.from({ length: times }, (_, index) => { const [made, got] = round(index); return guard.settle([made], [got], interrupted); });
const kinds = (verdicts: readonly { stop?: string; reminder?: string }[]) => verdicts.map(verdict => verdict.stop ? "stop" : verdict.reminder ? "remind" : "-").join(" ");

test("the same call with the same result is first reminded, then stopped", () => {
  const verdicts = repeat(new RepeatGuard(6), 6, index => { const made = call("read_file", index % 2 ? { path: "a", limit: 1 } : { limit: 1, path: "a" }); return [made, result(made, "same")]; });
  assert.equal(kinds(verdicts), "- - remind - remind stop");
  assert.equal(verdicts[5]!.stop, "Chiamata ripetuta senza progressi: read_file per 6 volte");
});

test("a long result is the same even if each copy is archived under a new number", () => {
  const verdicts = repeat(new RepeatGuard(3), 3, index => { const made = call("bash", { command: "npm test" }); return [made, result(made, `long [output_page id="tr${index}" page=1..4]`)]; });
  assert.match(kinds(verdicts), /stop$/);
});

test("changing results, waits and new messages never count", () => {
  const quiet = (round: (index: number) => readonly [ToolCallPart, ToolResultPart], interrupted = false) => assert.equal(kinds(repeat(new RepeatGuard(3), 5, round, interrupted)), "- - - - -");
  quiet(index => { const made = call("read_file", { path: "a" }); return [made, result(made, `${index}`)]; });
  quiet(index => { const made = call("read_file", { path: `${index}` }); return [made, result(made, "same")]; });
  quiet(index => { const made = call("browser_screenshot"); return [made, { ...result(made, "page"), media: [{ type: "image", mime: "image/png", data: `${index}` }] } as unknown as ToolResultPart]; });
  quiet(() => { const made = call("bash_output", { id: "1" }); return [made, result(made, "running")]; });
  quiet(() => { const made = call("execute", { mode: "call", tool: "process_monitor", args: { id: "1" } }); return [made, result(made, "running")]; });
  quiet(() => { const made = call("bash", { command: "sleep 30; curl -f localhost" }); return [made, result(made, "refused", true)]; });
  quiet(() => { const made = call("run_program", { code: "await new Promise(done => setTimeout(done, 5000)); return state.ready;" }); return [made, result(made, "false")]; });
  quiet(() => { const made = call("read_file", { path: "a" }); return [made, result(made, "same")]; }, true);
  assert.match(kinds(repeat(new RepeatGuard(3), 3, () => { const made = call("bash_output", { id: "missing" }); return [made, result(made, "unknown id", true)]; })), /stop$/);
});

test("calls inside execute are recognised by what they do, not by their identifiers", () => {
  const guard = new RepeatGuard(3), program = (inner: string, output: string) => {
    const outer = call("run_program", { code: `run ${++ids}` }), nested = call("read_file", { path: "a" });
    guard.called(outer); guard.called(nested, outer.id); guard.finished(nested, result(nested, inner)); guard.finished(outer, { ...result(outer, output), structuredContent: { code: outer.input["code"] } });
    return guard.settle([outer], [result(outer, `${output} archived as ${ids}`)], false);
  };
  program("same", "done"); program("changed", "done"); program("same", "done"); program("same", "done");
  assert.match(program("same", "done").stop ?? "", /read_file/);
});

test("the limit can be changed or turned off", () => {
  assert.deepEqual([repeatLimit({}), repeatLimit({ TALOS_REPEAT_STOP: "4" }), repeatLimit({ TALOS_REPEAT_STOP: "1" }), repeatLimit({ TALOS_REPEAT_STOP: "off" })], [6, 4, 6, Infinity]);
});

test("a stuck turn is reminded, stopped and explained", async t => {
  const root = mkdtempSync(join(tmpdir(), "repeat-guard-")); t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = { HOME: root, TALOS_CONFIG_DIR: join(root, "config"), TALOS_NO_GLOBAL_CONFIG: "1", TALOS_AUTO_TITLE: "0" };
  const config = { ...buildConfig({ cwd: root, env }), sessionDir: join(root, "sessions") }, session = Session.create(config.sessionDir), tools = new ToolRegistry();
  tools.register({ name: "step", description: "step", schema: { type: "object" }, handler: async () => ({ output: "done" }) } as unknown as Parameters<ToolRegistry["register"]>[0]);
  const requests: CompletionRequest[] = [], errors: string[] = [];
  const stuck: Provider = { id: "loop", models: ["m"], complete: async request => { requests.push(request); return { text: "", toolCalls: [call("step", { n: 1 })], stopReason: "tool_use" } as unknown as ModelTurn; } };
  await runTurn({ config: { ...config, model: "m" }, provider: stuck, tools, session, env, confirm: async () => true } as unknown as AgentDeps, "go",
    (event: AgentEvent) => { if (event.type === "error") errors.push(event.message); }, new AbortController().signal);
  assert.equal(requests.length, 6);
  assert.deepEqual(errors, ["Chiamata ripetuta senza progressi: step per 6 volte"]);
  const reminded = requests.map(request => JSON.stringify([request.turnContext, request.messages]).includes("TALOS_REPEAT"));
  assert.deepEqual(reminded.slice(0, 4), [false, false, false, true]);
  const card = runtimeFailure(errors[0]!); assert.equal(card.resumable, true); assert.match(card.detail, /step/);
});

test("the real execute tool is stopped in both forms, and not when the inner result changes", { timeout: 60_000 }, async t => {
  const root = mkdtempSync(join(tmpdir(), "repeat-guard-execute-")); t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = { HOME: root, TALOS_CONFIG_DIR: join(root, "config"), TALOS_NO_GLOBAL_CONFIG: "1", TALOS_AUTO_TITLE: "0", TALOS_REPEAT_STOP: "3" };
  const run = async (input: (revision: string, turn: number) => Record<string, unknown>, output: (count: number) => string) => {
    const config = { ...buildConfig({ cwd: root, env }), sessionDir: join(root, "sessions") }, session = Session.create(config.sessionDir), tools = createToolRegistry(env);
    let count = 0, turns = 0; const errors: string[] = [];
    tools.register({ name: "probe", description: "probe", schema: { type: "object", properties: {} }, handler: async () => output(++count) } as unknown as Parameters<ToolRegistry["register"]>[0]);
    const provider: Provider = { id: "loop", models: ["m"], complete: async () => (++turns > 5 ? { text: "end", toolCalls: [], stopReason: "end_turn" }
      : { text: "", toolCalls: [call("execute", input(tools.revision, turns))], stopReason: "tool_use" }) as unknown as ModelTurn };
    await runTurn({ config: { ...config, model: "m" }, provider, tools, session, env, confirm: async () => true } as unknown as AgentDeps, "go",
      (event: AgentEvent) => { if (event.type === "error") errors.push(event.message); }, new AbortController().signal);
    return { count, errors };
  };
  const single = (revision: string) => ({ mode: "call", revision, tool: "probe", args: {} });
  const program = (revision: string, turn: number) => ({ mode: "program", revision, code: `const run = ${turn}; await tools.probe({}); return "ok";` });
  assert.deepEqual(await run(single, () => "same"), { count: 3, errors: ["Chiamata ripetuta senza progressi: probe per 3 volte"] });
  const stopped = await run(program, () => "same"); assert.equal(stopped.count, 3); assert.match(stopped.errors[0] ?? "", /probe, run_program per 3 volte/);
  assert.deepEqual(await run(single, count => `${count}`), { count: 5, errors: [] });
  assert.deepEqual(await run(program, count => `${count}`), { count: 5, errors: [] });
});
