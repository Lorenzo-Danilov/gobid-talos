import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CommandWorkflowStore, commandWorkflowJobs, newRun, validateWorkflow, type CommandWorkflowRun } from "../src/core/command-workflows.js";
import { WorkflowLiveCard, elapsedText, workflowLiveRows } from "../src/tui/workflow-live.js";
import { getLanguage, setLanguage } from "../src/tui/i18n.js";
import { plainText } from "../src/tui/terminal-text.js";

const plain = (s: string) => s;
const style = { dim: plain, green: plain, red: plain, yellow: plain, accent: plain };
const workflow = validateWorkflow({ name: "deploy-dev", description: "deploy", steps: [
  { name: "build", run: "npm run build" }, { name: "test", run: "npm test" }, { name: "deploy", run: "./deploy.sh" },
] });
const T0 = Date.parse("2026-12-14T10:00:00Z");

function at(states: readonly string[], extra: Partial<CommandWorkflowRun> = {}): CommandWorkflowRun {
  const base = newRun(workflow, "s1", "model", "run-1", new Date(T0));
  return { ...base, ...extra, steps: base.steps.map((step, index) => ({ ...step, state: states[index] as never,
    ...(states[index] === "succeeded" ? { duration_ms: 12_300 } : {}),
    ...(states[index] === "running" ? { started_at: new Date(T0 + 12_300).toISOString() } : {}) })) };
}

function harness() {
  const log = ["header"];
  let listener: (run: CommandWorkflowRun) => void = () => {};
  let released = false;
  const target = { logLength: () => log.length, replaceTail: (lines: readonly string[], count: number) => { log.splice(log.length - count, count, ...lines); } };
  const source = { subscribe: (next: typeof listener) => { listener = next; return () => { released = true; }; } };
  let now = T0 + 20_000;
  const card = new WorkflowLiveCard({ name: "deploy-dev", target, source, style, width: () => 80, now: () => now, tickMs: 0 });
  return { log, card, emit: (run: CommandWorkflowRun) => listener(run), released: () => released, advance: (ms: number) => { now += ms; } };
}

test("while the workflow runs its steps appear under the card and update in place", () => {
  const original = getLanguage();
  try {
    setLanguage("it");
    const h = harness();
    h.emit(at(["succeeded", "running", "pending"]));
    assert.deepEqual(h.log.map(plainText), ["header", "   ⎿ 1/3 passi · 20,0 s", "     ✓ build  12,3 s", "     • test  in corso · 7,7 s", "     ○ deploy"]);
    h.advance(5_000);
    h.emit(at(["succeeded", "succeeded", "running"]));
    assert.equal(h.log.length, 5, "rows are replaced, not appended");
    assert.match(h.log[1]!, /2\/3 passi · 25,0 s/);
    h.emit(at(["succeeded", "succeeded", "succeeded"], { state: "succeeded" }));
    assert.deepEqual(h.log, ["header"], "when it ends the steps leave the chat");
    assert.equal(h.released(), true);
  } finally { setLanguage(original); }
});

test("the tool result removes the live steps; other workflows and foreign output are left alone", () => {
  const h = harness();
  h.emit({ ...at(["running", "pending", "pending"]), workflow: "altro" });
  assert.equal(h.log.length, 1);
  h.emit(at(["running", "pending", "pending"]));
  assert.equal(h.log.length, 5);
  h.card.stop();
  assert.deepEqual(h.log, ["header"]);
  const other = harness();
  other.emit(at(["running", "pending", "pending"]));
  other.log.push("testo del modello");
  other.emit(at(["succeeded", "running", "pending"]));
  other.card.stop();
  assert.equal(other.log.at(-1), "testo del modello", "never rewrites lines it no longer owns");
  assert.equal(other.released(), true);
});

test("long workflows show a window around the running step and durations read naturally", () => {
  const many = validateWorkflow({ name: "lungo", description: "x", steps: Array.from({ length: 14 }, (_, i) => ({ name: `passo-${i + 1}`, run: "true" })) });
  const base = newRun(many, "s1", "model", "r", new Date(T0));
  const run = { ...base, steps: base.steps.map((step, i) => ({ ...step, state: (i < 9 ? "succeeded" : i === 9 ? "running" : "pending") as never })) };
  const rows = workflowLiveRows(run, T0 + 1000, 60, style).map(plainText);
  assert.ok(rows.length <= 11);
  assert.ok(rows.some(row => row.includes("passo-10")));
  assert.ok(rows.some(row => /6 passi prima|6 earlier steps/.test(row)));
  for (const row of rows) assert.ok(row.length < 60);
  assert.match(elapsedText(125_000), /^2 min 5 s$/);
  assert.match(elapsedText(3_900_000), /^1 h 5 min$/);
});

test("the job registry broadcasts every update of a running workflow to subscribers", async () => {
  const root = mkdtempSync(join(tmpdir(), "workflow-live-"));
  const env = { ...process.env, HOME: root, TALOS_CONFIG_DIR: join(root, "config") };
  const store = new CommandWorkflowStore(join(root, "project"), env);
  const saved = store.save(validateWorkflow({ name: "live-broadcast", description: "x", steps: [{ name: "uno", run: "true" }, { name: "due", run: "true" }] }));
  const seen: string[] = [];
  const release = commandWorkflowJobs.subscribe(run => seen.push(`${run.state}:${run.steps.map(step => step.state).join(",")}`));
  await commandWorkflowJobs.start(saved, newRun(saved, "s1", "model"), { store, runStep: async () => ({ ok: true, output: "ok" }) });
  release();
  assert.equal(seen[0], "running:pending,pending");
  assert.ok(seen.includes("running:running,pending"));
  assert.equal(seen.at(-1), "succeeded:succeeded,succeeded");
  const count = seen.length;
  await commandWorkflowJobs.start(saved, newRun(saved, "s1", "model"), { store, runStep: async () => ({ ok: true, output: "ok" }) });
  assert.equal(seen.length, count, "unsubscribed listeners stop receiving updates");
});
