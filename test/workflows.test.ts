import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseWorkflow, runWorkflow } from "../src/core/workflows.js";
import { sandboxBackend } from "../src/core/sandbox.js";

test("workflow metadata is literal, never executes calls or spreads", () => {
  const workflow = parseWorkflow("export const meta = { name: 'audit', description: 'Check files', phases: ['Check'] }; return args", "audit.js");
  assert.equal(workflow.name, "audit"); assert.deepEqual(workflow.phases, ["Check"]);
  for (const meta of ["{ name: call(), description: 'x' }", "{ ...globalThis }", "{ get name() { return 'x' } }"]) assert.throws(() => parseWorkflow(`export const meta = ${meta}; return 1`, "bad.js"));
});
test("isolated workflows resume ordered completed calls and invalidate following calls after changes", { skip: !sandboxBackend() }, async () => {
  const cwd = mkdtempSync(join(tmpdir(), "workflow-")), env = { ...process.env, HOME: cwd, TALOS_CONFIG_DIR: join(cwd, "config") }, signal = new AbortController().signal;
  const ctx = { cwd, env, signal, sessionId: "owner", confirm: async () => true };
  let calls = 0;
  const execute = async (prompt: string) => { calls++; return prompt.toUpperCase(); };
  const workflow = parseWorkflow("export const meta = {name:'audit',description:'Test'}; await phase('Check'); return await pipeline(['a','b'], x => agent(x))", "audit.js");
  const first = await runWorkflow(workflow, "", ctx, execute); assert.deepEqual(first.result, ["A", "B"]); assert.equal(calls, 2);
  await runWorkflow(workflow, "", ctx, execute, { resumeId: first.id }); assert.equal(calls, 2);
  const changed = { ...workflow, body: workflow.body.replace("['a','b']", "['x','b']") };
  await runWorkflow(changed, "", ctx, execute, { resumeId: first.id }); assert.equal(calls, 4);
  const forbidden = { ...workflow, body: "return Date.now()" };
  await assert.rejects(runWorkflow(forbidden, "", ctx, execute), /timestamps/);
  await assert.rejects(runWorkflow({ ...workflow, body: "return process.env" }, "", ctx, execute), /process is not defined/);
});

test("structured output rejects contradictory schemas before execution and validates nested results", async () => {
  const { checkOutputSchema, outputSchemaError, extractStructuredOutput } = await import("../src/core/structured-output.js");
  assert.throws(() => checkOutputSchema({ type: "object", required: ["missing"], additionalProperties: false }), /contraddittorio/);
  const schema = { type: "object", required: ["files"], additionalProperties: false, properties: { files: { type: "array", items: { type: "string" }, minItems: 1 } } };
  checkOutputSchema(schema); assert.equal(outputSchemaError(schema, { files: ["a.ts"] }), null); assert.match(outputSchemaError(schema, { files: [5] })!, /tipo/);
  assert.deepEqual(extractStructuredOutput('Agent report:\n```json\n{"files":["a.ts"]}\n```'), { files: ["a.ts"] });
});

test("background workflows survive the parent turn and stop their owned agent work explicitly", { skip: !sandboxBackend() }, async () => {
  const { workflowJobs } = await import("../src/core/workflow-jobs.js"), { WorkflowStore } = await import("../src/core/workflows.js"), { runtimeEvents } = await import("../src/core/runtime-events.js");
  const cwd = mkdtempSync(join(tmpdir(), "workflow-background-")), env = { ...process.env, HOME: cwd, TALOS_CONFIG_DIR: join(cwd, "config") }, parent = new AbortController(), sessionId = "background-owner";
  let started = false, aborted = false;
  const workflow = parseWorkflow("export const meta={name:'background',description:'Test cancellation'};return await agent('long task')", "background.js");
  const job = workflowJobs.start(workflow, "", { cwd, env, sessionId, signal: parent.signal, confirm: async () => true }, async (_prompt, _options, signal) => {
    started = true; return await new Promise((_done, reject) => { signal.addEventListener("abort", () => { aborted = true; reject(new Error("Stopped")); }, { once: true }); });
  });
  parent.abort(); const until = Date.now() + 2000; while (!started && Date.now() < until) await new Promise(done => setTimeout(done, 10));
  assert.equal(started, true); assert.equal(aborted, false); assert.throws(() => workflowJobs.stop(job.id, "other"), /appartenente/);
  workflowJobs.stop(job.id, sessionId); const stopped = Date.now() + 1000; while (!aborted && Date.now() < stopped) await new Promise(done => setTimeout(done, 10));
  assert.equal(aborted, true); assert.equal(new WorkflowStore(env).read(job.id, sessionId).state, "paused"); runtimeEvents.drain(sessionId);
});

test("plugin workflow discovery respects exact manifest paths and namespaces each command", async () => {
  const { mkdirSync, writeFileSync } = await import("node:fs"), { installPlugin } = await import("../src/plugins/store.js"), { discoverWorkflows } = await import("../src/core/workflows.js");
  const root = mkdtempSync(join(tmpdir(), "workflow-manifest-")), source = join(root, "source"); mkdirSync(join(source, ".claude-plugin"), { recursive: true }); mkdirSync(join(source, "custom")); mkdirSync(join(source, "workflows"));
  writeFileSync(join(source, ".claude-plugin/plugin.json"), '{"name":"selected","workflows":"./custom/allowed.js"}');
  for (const file of ["custom/allowed.js", "custom/unlisted.js", "workflows/default.js"]) writeFileSync(join(source, file), `export const meta={name:'${file.split('/')[1]!.slice(0,-3)}',description:'Test'};return args`);
  const env = { ...process.env, HOME: root, TALOS_CONFIG_DIR: join(root, "config"), TALOS_NO_GLOBAL_CONFIG: "0" }; installPlugin(env, source);
  const inventory = discoverWorkflows(root, env, true); assert.deepEqual(inventory.workflows.map(item => item.name), ["selected:allowed"]);
});
