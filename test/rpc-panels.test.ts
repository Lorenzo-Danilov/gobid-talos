import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { PassThrough } from "node:stream";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bootstrap } from "../src/core/bootstrap.js";
import { CommandWorkflowStore, validateWorkflow } from "../src/core/command-workflows.js";
import { startRpc } from "../src/rpc/server.js";
import { commandSourcesFrom } from "../src/rpc/slash-commands.js";
import { WorkflowProgress, workflowPlanGroup } from "../src/rpc/panels.js";

type Line = { id: string | null; event: Record<string, unknown> };

/** A Talos RPC session over a fake model; `answers` reply to the panels' questions in order. */
async function rpcHarness(answers: ((request: Record<string, unknown>) => string | number)[] = []) {
  const cwd = mkdtempSync(join(tmpdir(), "talos-panels-rpc-"));
  const env = { ...process.env, HOME: cwd, TALOS_CONFIG_DIR: join(cwd, "config"), TALOS_NO_GLOBAL_CONFIG: "1", TALOS_DEFAULT_TRUST: "deny",
    TALOS_MODELS_DEV: "0", TALOS_WORKSPACE_SESSIONS: "0", TALOS_CTX_LEARN: "0", TALOS_AUTO_TITLE: "0" };
  const harness = await bootstrap({ cwd, env });
  new CommandWorkflowStore(cwd, harness.env).save(validateWorkflow({ name: "prova", description: "Due passi",
    steps: [{ name: "uno", run: "echo primo" }, { name: "due", run: "echo secondo" }] }, "user"));
  const turns: string[] = [];
  const provider = { id: "fixture", models: [], complete: async (request: { system?: string; messages: { content: unknown }[] }) => {
    if (String(request.system ?? "").startsWith("Evaluate whether an explicitly authorized goal")) return { text: JSON.stringify({ decision: "completed", reason: "fatto" }), toolCalls: [], stopReason: "end" };
    turns.push(JSON.stringify(request.messages.at(-1)?.content ?? ""));
    return { text: "ok", toolCalls: [], stopReason: "end" };
  } };
  const input = new PassThrough();
  const lines: Line[] = [];
  const deps = { ...harness.deps(async () => true), provider } as ReturnType<typeof harness.deps>;
  startRpc(deps, { autoApprove: true, io: { input, write: (line) => {
    const parsed = JSON.parse(line) as Line;
    lines.push(parsed);
    if (parsed.event["type"] === "ui_request") {
      const answer = answers.shift();
      input.write(JSON.stringify({ id: `u-${lines.length}`, type: "ui_response", requestId: parsed.event["requestId"], value: answer ? answer(parsed.event) : undefined }) + "\n");
    }
  } }, commands: commandSourcesFrom(harness) });
  const send = async (id: string, text: string): Promise<Line[]> => {
    input.write(JSON.stringify({ id, type: "prompt", text }) + "\n");
    for (let i = 0; i < 1000; i++) {
      const mine = lines.filter((line) => line.id === id);
      if (mine.some((line) => line.event["type"] === "done" || line.event["type"] === "error")) return mine;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error("timeout");
  };
  const close = () => { input.end(); harness.dispose(); rmSync(cwd, { recursive: true, force: true }); };
  return { turns, lines, send, close };
}

const ofType = (events: Line[], type: string) => events.filter((line) => line.event["type"] === type).map((line) => line.event);

test("/workflow:<nome> parte senza il modello: in chat l'esito", async (t) => {
  const rpc = await rpcHarness();
  t.after(rpc.close);
  const events = await rpc.send("w1", "/workflow:prova");
  assert.equal(rpc.turns.length, 0);
  assert.equal(ofType(events, "tool_call").length, 0);
  const said = ofType(events, "command_output").map((event) => String(event["text"])).join("");
  assert.match(said, /✓ \*\*prova\*\* · succeeded · 2\/2 passi/);
  assert.equal(events.at(-1)!.event["type"], "done");
});

test("workflowPlanGroup: il passo in corso mostra l'ultima riga, quello fallito l'exit", () => {
  const base = { id: "abcdef1234", workflow: "w", session_id: "s", origin: "user" as const, pid: 1, started_at: "2026-12-21T09:00:00.000Z" };
  const group = workflowPlanGroup({ ...base, state: "running", steps: [
    { name: "a", command: "x", state: "failed", output: "boom", exit_code: 2 },
    { name: "b", command: "y", state: "running", output: "riga 1\nriga 2\n" },
    { name: "c", command: "z", state: "pending", output: "" }] });
  assert.deepEqual(group.tasks.map((task) => [task.title, task.status]), [["1. a — ✗ exit 2", "failed"], ["2. b — riga 2", "running"], ["3. c", "pending"]]);
  assert.equal(group.title, "Workflow w");
});

test("l'output di un passo arriva mentre il passo gira", async () => {
  const { executeCommandWorkflow, newRun, validateWorkflow: validate, CommandWorkflowStore: Store } = await import("../src/core/command-workflows.js");
  const dir = mkdtempSync(join(tmpdir(), "talos-live-out-"));
  try {
    const workflow = validate({ name: "lento", description: "x", steps: [{ name: "a", run: "x" }] }, "user");
    const seen: string[] = [];
    await executeCommandWorkflow(workflow, newRun(workflow, "s", "user"), {
      store: new Store(dir, { ...process.env, HOME: dir }), signal: new AbortController().signal,
      runStep: async (_step, _signal, _text, onOutput) => { onOutput?.("riga 1\n"); await new Promise((r) => setTimeout(r, 400)); onOutput?.("riga 2\n"); return { ok: true, output: "riga 1\nriga 2\n", exitCode: 0 }; },
      onUpdate: (run) => { if (run.steps[0]!.state === "running") seen.push(run.steps[0]!.output); },
    });
    assert.ok(seen.includes("riga 1\n"), JSON.stringify(seen));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("/workflow senza nome apre il pannello e avvia quello scelto", async (t) => {
  const rpc = await rpcHarness([(request) => (request["items"] as string[]).findIndex((item) => item.startsWith("prova"))]);
  t.after(rpc.close);
  const events = await rpc.send("w2", "/workflow");
  const panel = rpc.lines.find((line) => line.event["type"] === "ui_request")!.event;
  assert.equal(panel["kind"], "select");
  assert.equal(panel["title"], "Workflow del progetto");
  assert.match(ofType(events, "command_output").map((event) => String(event["text"])).join(""), /\*\*prova\*\* · succeeded/);
});

test("/goal senza argomenti apre il pannello: imposta la condizione e Talos lavora", async (t) => {
  const rpc = await rpcHarness([() => 0, () => "i test passano"]);
  t.after(rpc.close);
  const events = await rpc.send("g1", "/goal");
  const requests = rpc.lines.filter((line) => line.event["type"] === "ui_request").map((line) => line.event["kind"]);
  assert.deepEqual(requests, ["select", "input"]);
  assert.equal(rpc.turns.length, 1);
  assert.match(rpc.turns[0]!, /i test passano/);
  assert.match(String(ofType(events, "command_output")[0]!["text"]), /obiettivo attiva/);
});

test("/goal annullato dal pannello non avvia turni", async (t) => {
  const rpc = await rpcHarness([]);
  t.after(rpc.close);
  await rpc.send("g2", "/goal");
  assert.equal(rpc.turns.length, 0);
});

test("/permissions senza controllo dei permessi lo dice invece di fallire", async (t) => {
  const rpc = await rpcHarness();
  t.after(rpc.close);
  const events = await rpc.send("p1", "/permissions");
  assert.match(String(ofType(events, "command_output")[0]!["text"]), /non disponibile/);
});

test("WorkflowProgress scrive una riga per ogni passo che parte o finisce", () => {
  const progress = new WorkflowProgress();
  const base = { id: "r", workflow: "w", session_id: "s", origin: "user" as const, pid: 1, started_at: "2026-12-21T09:00:00.000Z" };
  assert.equal(progress.lines({ ...base, state: "running", steps: [{ name: "a", command: "x", state: "running", output: "" }] }), "▶ w · 1 passi\n• 1. a …\n");
  assert.equal(progress.lines({ ...base, state: "running", steps: [{ name: "a", command: "x", state: "running", output: "" }] }), "");
  assert.equal(progress.lines({ ...base, state: "failed", steps: [{ name: "a", command: "x", state: "failed", output: "boom", exit_code: 2, duration_ms: 1500 }] }),
    "✗ 1. a (1.5 s · exit 2)\n    boom\n✗ failed\n");
});
