import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseWorkflow, WorkflowStore } from "../src/core/workflows.js";
import { workflowJobs } from "../src/core/workflow-jobs.js";
import { runtimeEvents } from "../src/core/runtime-events.js";
import { sandboxBackend } from "../src/core/sandbox.js";
import { registerWorkflowTools } from "../src/tools/workflows.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { workflowAgentOptions } from "../src/tui/workflows-menu.js";

const until = async (check: () => boolean) => {
  for (let i = 0; i < 500; i++) { if (check()) return; await new Promise((resolve) => setTimeout(resolve, 10)); }
  throw new Error("condizione mai raggiunta");
};

function fixture(t: { after(fn: () => void): void }, sessionId: string) {
  const cwd = mkdtempSync(join(tmpdir(), "talos-workflow-agent-"));
  t.after(() => { runtimeEvents.drain(sessionId); rmSync(cwd, { recursive: true, force: true }); });
  const env = { ...process.env, HOME: cwd, TALOS_CONFIG_DIR: join(cwd, "config") };
  const started: string[] = [], aborted: string[] = [], finish = new Map<string, () => void>();
  const execute = (prompt: string, _options: Record<string, unknown>, signal: AbortSignal) => new Promise<unknown>((resolve, reject) => {
    started.push(prompt); finish.set(prompt, () => resolve(prompt.toUpperCase()));
    signal.addEventListener("abort", () => { aborted.push(prompt); reject(new Error("fermato")); }, { once: true });
  });
  return { cwd, env, store: new WorkflowStore(env), started, aborted, finish, execute, ctx: { cwd, env, sessionId, signal: new AbortController().signal, confirm: async () => true } };
}

test("fermare un agente lascia finire gli altri e il workflow", { skip: !sandboxBackend() }, async (t) => {
  const sessionId = "ferma-uno", f = fixture(t, sessionId);
  const workflow = parseWorkflow("export const meta={name:'tre',description:'Tre agenti'};return await Promise.all([agent('a',{label:'Primo'}),agent('b'),agent('c')])", "tre.js");
  const job = workflowJobs.start(workflow, "", f.ctx, f.execute, { concurrency: 2 });
  await until(() => f.started.length === 2 && f.store.read(job.id, sessionId).calls.length === 3);
  assert.deepEqual(workflowAgentOptions(f.store.read(job.id, sessionId)).map((option) => option.value), ["agent:0", "agent:1", "agent:2"]);
  assert.match(workflowAgentOptions(f.store.read(job.id, sessionId))[0]!.label, /Primo/);
  assert.throws(() => workflowJobs.stopAgent(job.id, 0, "altra"), /appartenente/);
  assert.throws(() => workflowJobs.stopAgent(job.id, 9, sessionId), /non in esecuzione/);
  workflowJobs.stopAgent(job.id, 2, sessionId);
  await until(() => f.store.read(job.id, sessionId).calls[2]!.state === "stopped");
  assert.deepEqual(f.started, ["a", "b"], "un agente in coda si ferma senza partire");
  workflowJobs.stopAgent(job.id, 0, sessionId);
  await until(() => f.store.read(job.id, sessionId).calls[0]!.state === "stopped");
  assert.deepEqual(f.aborted, ["a"]);
  f.finish.get("b")!();
  await until(() => f.store.read(job.id, sessionId).state !== "running");
  const run = f.store.read(job.id, sessionId);
  assert.equal(run.state, "completed");
  assert.deepEqual(run.result, [null, "B", null]);
  assert.deepEqual(workflowAgentOptions(run), []);
  assert.throws(() => workflowJobs.stopAgent(job.id, 1, sessionId), /non in esecuzione/);
});

test("alla ripresa l'agente fermato riparte", { skip: !sandboxBackend() }, async (t) => {
  const sessionId = "ferma-riprendi", f = fixture(t, sessionId);
  const workflow = parseWorkflow("export const meta={name:'due',description:'Due agenti'};return [await agent('a'), await agent('b')]", "due.js");
  const job = workflowJobs.start(workflow, "", f.ctx, f.execute);
  await until(() => f.started.length === 1);
  f.finish.get("a")!();
  await until(() => f.started.length === 2);
  workflowJobs.stopAgent(job.id, 1, sessionId);
  await until(() => f.store.read(job.id, sessionId).state === "completed");
  workflowJobs.start(workflow, "", f.ctx, f.execute, { resumeId: job.id });
  await until(() => f.started.length === 3);
  assert.deepEqual(f.started, ["a", "b", "b"]);
  f.finish.get("b")!();
  await until(() => f.store.read(job.id, sessionId).state === "completed");
  assert.deepEqual(f.store.read(job.id, sessionId).result, ["A", "B"]);
});

test("lo strumento chiede conferma prima di fermare un agente", async (t) => {
  const sessionId = "ferma-strumento", f = fixture(t, sessionId), tools = new ToolRegistry(), asked: string[] = [];
  registerWorkflowTools(tools, f.env, false);
  const call = (allowed: boolean) => tools.get("workflow")!.handler({ action: "stop", run_id: "r-1", agent: 1 }, { ...f.ctx, confirm: async (action, detail) => { asked.push(action + ":" + detail); return allowed; } });
  await assert.rejects(async () => call(false), /non autorizzato/);
  await assert.rejects(async () => call(true), /non appartenente/);
  assert.deepEqual(asked, ["workflow_stop:r-1 · agente 1", "workflow_stop:r-1 · agente 1"]);
});
