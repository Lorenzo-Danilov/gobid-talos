import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CommandWorkflowStore, commandWorkflowJobs, newRun, validateWorkflow, type CommandWorkflowRun } from "../src/core/command-workflows.js";
import { WorkflowLiveCard, elapsedText, workflowLiveRows } from "../src/tui/workflow-live.js";
import { getLanguage, setLanguage } from "../src/tui/i18n.js";
import { plainText } from "../src/tui/terminal-text.js";
import { BottomInput } from "../src/tui/bottom-input.js";
import type { TuiTheme } from "../src/tui/branding.js";
import { makeSink } from "../src/tui/repl.js";
import { ReviewStore } from "../src/tui/review-store.js";
import type { AgentEvent } from "../src/core/types.js";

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
  const shown = new Map<string, (columns: number) => readonly string[]>();
  let listener: (run: CommandWorkflowRun) => void = () => {};
  let released = false, now = T0 + 20_000;
  const target = { setLiveRows: (key: string, _index: number, rows: (columns: number) => readonly string[]) => { shown.set(key, rows); }, clearLiveRows: (key: string) => { shown.delete(key); } };
  const source = { subscribe: (next: typeof listener) => { listener = next; return () => { released = true; }; } };
  const card = new WorkflowLiveCard({ key: "c1", index: 0, name: "deploy-dev", target, source, style, now: () => now, tickMs: 0 });
  return { card, rows: () => (shown.get("c1")?.(80) ?? []).map(plainText), emit: (run: CommandWorkflowRun) => listener(run), released: () => released, advance: (ms: number) => { now += ms; } };
}

function inItalian(check: () => void): void {
  const original = getLanguage();
  try { setLanguage("it"); check(); } finally { setLanguage(original); }
}

test("while the workflow runs its steps are listed and update in place", () => inItalian(() => {
  const h = harness();
  h.emit(at(["succeeded", "running", "pending"]));
  assert.deepEqual(h.rows(), ["   └ 1/3 passi · 20,0 s", "     ✓ Build  12,3 s", "     • Test  in corso · 7,7 s", "     ○ Deploy"]);
  h.advance(5_000);
  h.emit(at(["succeeded", "succeeded", "running"]));
  assert.match(h.rows()[0]!, /2\/3 passi · 25,0 s/);
  h.card.result("✓ deploy-dev · succeeded · run-1");
  assert.deepEqual(h.rows(), [], "when the call waited for the end, its own row already tells the outcome");
  assert.equal(h.released(), true);
}));

test("a background workflow keeps its steps after the call returns and closes on one row", () => inItalian(() => {
  const h = harness();
  h.emit(at(["running", "pending", "pending"]));
  h.card.result(JSON.stringify({ run_id: "run-1", steps: 3 }));
  h.emit(at(["succeeded", "running", "pending"]));
  assert.equal(h.rows().length, 4);
  const ended_at = new Date(T0 + 65_000).toISOString();
  h.emit(at(["succeeded", "succeeded", "succeeded"], { state: "succeeded", ended_at }));
  h.advance(60_000);
  assert.deepEqual(h.rows(), ["   └ ✓ Completato · 3/3 passi · 1 min 5 s"]);
  assert.equal(h.released(), true);
  const failed = harness();
  failed.emit(at(["running", "pending", "pending"]));
  failed.card.result(JSON.stringify({ run_id: "run-1" }));
  failed.emit(at(["succeeded", "failed", "skipped"], { state: "failed", ended_at }));
  assert.deepEqual(failed.rows(), ["   └ ✗ Non riuscito · Test · 1 min 5 s"]);
}));

test("other workflows and refused starts leave nothing behind", () => {
  const h = harness();
  h.emit({ ...at(["running", "pending", "pending"]), workflow: "altro" });
  assert.deepEqual(h.rows(), []);
  h.emit(at(["running", "pending", "pending"]));
  h.card.stop();
  assert.deepEqual(h.rows(), []);
  assert.equal(h.released(), true);
});

test("in the chat the steps stay under their workflow while text and checks arrive below", () => inItalian(() => {
  const theme = new Proxy({}, { get: () => (text: string) => text }) as TuiTheme;
  const review = new ReviewStore(); review.begin("test");
  const input = new BottomInput({ review, promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null,
    onSubmit: async () => {}, onQuit: () => {}, verbosity: () => "low" });
  const p = input as unknown as { active: boolean; alternateScreen: boolean; paintedRows: readonly string[]; cols(): number; rows(): number;
    render(): void; paint(rows: readonly string[]): void };
  p.active = true; p.alternateScreen = true; p.cols = () => 110; p.rows = () => 40; p.paint = rows => { p.paintedRows = rows; };
  const sink = makeSink(theme, () => 110, process.cwd(), {}, input);
  const send = (event: AgentEvent): void => { review.record(event); sink(event); };
  const call = (id: string, args: Record<string, unknown>): void => send({ type: "tool_call", call: { type: "tool_call", id, name: "workflow", input: args } });
  const result = (id: string, output: string): void => send({ type: "tool_result", result: { type: "tool_result", callId: id, output } });
  const emit = (run: CommandWorkflowRun): void => { for (const listener of [...(commandWorkflowJobs as unknown as { listeners: Set<(run: CommandWorkflowRun) => void> }).listeners]) listener(run); };
  const view = (): string => { p.render(); return p.paintedRows.map(plainText).join("\n"); };
  try {
    call("w1", { action: "run", name: "deploy-dev" });
    emit(at(["running", "pending", "pending"]));
    result("w1", JSON.stringify({ run_id: "run-1", name: "deploy-dev", steps: 3 }));
    send({ type: "text", delta: "Intanto controllo le note." });
    for (const id of ["r1", "r2", "r3"]) { call(id, { action: "runs", run_id: "run-1" }); result(id, "• deploy-dev · running · run-1"); }
    emit(at(["succeeded", "running", "pending"]));
    assert.match(view(), /Workflow[^\n]*deploy-dev[^\n]*\n +└ 1\/3 passi[^\n]*\n +✓ Build[^\n]*\n +• Test  in corso[^\n]*\n +○ Deploy[\s\S]*Intanto controllo le note/);
    assert.match(view(), /▸ 3 strumenti · Workflow: controlla l'avanzamento/);
    send({ type: "done" });
    emit(at(["succeeded", "succeeded", "succeeded"], { state: "succeeded", ended_at: new Date(T0 + 65_000).toISOString() }));
    assert.match(view(), /deploy-dev[^\n]*\n +└ ✓ Completato · 3\/3 passi · 1 min 5 s\n[\s\S]*Intanto controllo le note/);
    assert.doesNotMatch(view(), /○ Deploy|• Test/);
  } finally { input.setStatus(null); p.active = false; }
}));

test("long workflows show a window around the running step and durations read naturally", () => {
  const many = validateWorkflow({ name: "lungo", description: "x", steps: Array.from({ length: 20 }, (_, i) => ({ name: `passo-${i + 1}`, run: "true" })) });
  const base = newRun(many, "s1", "model", "r", new Date(T0));
  const run = { ...base, steps: base.steps.map((step, i) => ({ ...step, state: (i < 11 ? "succeeded" : i === 11 ? "running" : "pending") as never })) };
  const rows = workflowLiveRows(run, T0 + 1000, 60, style).map(plainText);
  assert.ok(rows.length <= 15);
  assert.ok(rows.some(row => row.includes("Passo 12")));
  assert.ok(rows.some(row => /8 passi prima|8 earlier steps/.test(row)));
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
