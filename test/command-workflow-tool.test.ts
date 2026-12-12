import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ToolCallPart, ToolContext } from "../src/core/types.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { bashTool } from "../src/tools/builtin.js";
import { registerWorkflowTools } from "../src/tools/workflows.js";
import { invokeToolCall } from "../src/core/tool-executor.js";
import { CommandWorkflowStore } from "../src/core/command-workflows.js";
import { runtimeEvents } from "../src/core/runtime-events.js";

function setup(permissionDecision?: ToolContext["permissionDecision"], complete?: (request: { prompt: string; model?: string }) => Promise<string>) {
  const root = mkdtempSync(join(tmpdir(), "workflow-tool-")), cwd = join(root, "shop");
  mkdirSync(cwd);
  const env = { ...process.env, HOME: root, TALOS_CONFIG_DIR: join(root, "config"), TALOS_NO_GLOBAL_CONFIG: "1" };
  const registry = new ToolRegistry();
  registry.register(bashTool);
  registerWorkflowTools(registry, env, false, complete);
  const confirms: { action: string; detail: string }[] = [];
  const sessionId = "session-" + Math.random().toString(36).slice(2);
  const ctx: ToolContext = { cwd, env, sessionId, tools: registry, signal: new AbortController().signal,
    confirm: async (action, detail) => { confirms.push({ action, detail }); return true; }, ...(permissionDecision ? { permissionDecision } : {}) };
  const call = (input: Record<string, unknown>) => invokeToolCall({ type: "tool_call", id: "t-" + Math.random(), name: "workflow", input }, ctx);
  return { cwd, env, ctx, call, confirms, sessionId, store: new CommandWorkflowStore(cwd, env) };
}

const release = {
  name: "release-check", description: "Build, verifica e pubblicazione",
  steps: [
    { name: "build", run: `node -e "require('fs').writeFileSync('built.txt','v1')"` },
    { name: "verify", run: `node -e "process.exit(require('fs').readFileSync('built.txt','utf8')==='v1'?0:4)"` },
    { name: "publish", run: `node -e "console.log('registry rifiuta la versione'); process.exit(3)"` },
    { name: "announce", run: "echo annuncio" },
  ],
};

test("il modello crea un workflow ordinario e lo esegue con una sola conferma che elenca tutti i comandi", async () => {
  const { cwd, call, confirms, store } = setup();
  const created = await call({ action: "create", workflow: release });
  assert.equal(created.isError, false, created.output);
  assert.match(created.output, /Creato il workflow release-check \(4 passi\)/);
  assert.equal(existsSync(join(cwd, ".talos")), false);
  assert.equal(confirms.length, 0);

  const duplicate = await call({ action: "create", workflow: release });
  assert.match(duplicate.output, /usa action=update/);

  const result = await call({ action: "run", name: "release-check", background: false });
  assert.equal(result.isError, false, result.output);
  assert.match(result.output, /✗ release-check · failed/);
  assert.match(result.output, /✓ build[\s\S]*✓ verify[\s\S]*✗ publish \(failed · [\d.]+ s · exit 3\)[\s\S]*registry rifiuta la versione[\s\S]*– announce \(skipped · un passo precedente e' fallito\)/);
  assert.deepEqual(confirms.map(item => item.action), ["workflow"]);
  for (const step of release.steps) assert.ok(confirms[0]!.detail.includes(step.run), step.name);
  assert.ok(existsSync(join(cwd, "built.txt")));

  const last = store.lastRun("release-check")!;
  assert.deepEqual(last.steps.map(step => step.state), ["succeeded", "succeeded", "failed", "skipped"]);
  assert.equal(last.origin, "model");

  const listed = JSON.parse((await call({ action: "list" })).output) as Record<string, unknown>[];
  assert.deepEqual(listed.map(item => [item["kind"], item["name"]]), [["commands", "release-check"]]);
  assert.deepEqual(listed[0]!["last_run"], { id: last.id, state: "failed", started_at: last.started_at, failed_step: "publish" });

  const runs = await call({ action: "runs", name: "release-check" });
  assert.match(runs.output, /✗ publish/);
});

test("aggiornare, mostrare ed eliminare un workflow; l'eliminazione chiede conferma", async () => {
  const { call, confirms } = setup();
  await call({ action: "create", workflow: release });
  const updated = await call({ action: "update", workflow: { ...release, steps: release.steps.slice(0, 2) } });
  assert.match(updated.output, /Aggiornato il workflow release-check \(2 passi\)/);
  const shown = await call({ action: "show", name: "release-check" });
  assert.equal(JSON.parse(shown.output).steps.length, 2);
  const deleted = await call({ action: "delete", name: "release-check" });
  assert.match(deleted.output, /eliminato/);
  assert.deepEqual(confirms.map(item => item.action), ["workflow_delete"]);
  assert.match((await call({ action: "show", name: "release-check" })).output, /non trovato/);
});

test("un passo negato dalle regole blocca l'intero workflow prima di eseguire qualcosa", async () => {
  const deny = (call: ToolCallPart) => String(call.input["command"] ?? "").includes("rm -rf") ? "deny" as const : "none" as const;
  const { cwd, call, confirms } = setup(deny);
  await call({ action: "create", workflow: { name: "cleanup", description: "Pulizia", steps: [
    { name: "marker", run: `node -e "require('fs').writeFileSync('ran.txt','x')"` }, { name: "wipe", run: "rm -rf build" }] } });
  const result = await call({ action: "run", name: "cleanup", background: false });
  assert.equal(result.isError, true);
  assert.match(result.output, /le regole dei permessi negano i passi wipe/);
  assert.equal(confirms.length, 0);
  assert.equal(existsSync(join(cwd, "ran.txt")), false);
});

test("in background il modello riceve l'esito per passo con una notifica", async () => {
  const { call, sessionId, store } = setup();
  await call({ action: "create", workflow: { name: "ping", description: "Controllo rapido", steps: [{ name: "hello", run: "echo ciao-workflow" }] } });
  const started = JSON.parse((await call({ action: "run", name: "ping" })).output) as { run_id: string };
  const deadline = Date.now() + 15000;
  while (store.readRun(started.run_id)?.state === "running" && Date.now() < deadline) await new Promise(done => setTimeout(done, 25));
  const run = store.readRun(started.run_id)!;
  assert.equal(run.state, "succeeded");
  assert.match(run.steps[0]!.output, /ciao-workflow/);
  await new Promise(done => setTimeout(done, 20));
  const events = runtimeEvents.drain(sessionId).filter(event => event.source === "workflow");
  assert.equal(events.length, 1);
  assert.match(JSON.stringify(events[0]!.data), /"status":"succeeded".*✓ hello/);
});

test("con bash vero: input, capture quotato fra i passi, rollback dopo fail_if e un passo prompt che interpreta l'output", async () => {
  const prompts: { prompt: string; model?: string }[] = [];
  const { cwd, env, call, confirms } = setup(undefined, async request => { prompts.push(request); return "VERDETTO: rollback eseguito, servizio stabile\n" + "x".repeat(9000) + "\nFINE"; });
  await call({ action: "create", workflow: {
    name: "ship", description: "Rilascio", inputs: [{ name: "env", default: "staging" }],
    steps: [
      { name: "version", run: `node -e "console.log('version: 2.3.1')"`, capture: { VERSION: "version: (\\S+)" } },
      { name: "deploy", run: `node -e "console.log('deploy', process.argv[1], process.argv[2]); console.log('ERROR: health check')" {{env}} {{VERSION}}`, fail_if: "^ERROR" },
      { name: "rollback", run: `node -e "require('fs').writeFileSync('rolled-back.txt', process.argv[1])" {{steps.deploy.output}}`, if: "failure" },
      { name: "review", prompt: "Deploy di {{VERSION}} su {{env}} fallito con: {{steps.deploy.output}}. Valuta lo stato.", if: "always", model: "anthropic/claude-haiku-4-5", success_if: "^VERDETTO", capture: { VERDICT: "VERDETTO: (.*)" } },
    ],
    output: "{{run.state}} {{VERSION}} su {{env}} · {{VERDICT}}",
  } });
  const result = await call({ action: "run", name: "ship", background: false, inputs: { env: "prod eu" } });
  assert.equal(result.isError, false, result.output);
  assert.match(result.output, /input: env=prod eu/);
  assert.match(result.output, /✗ deploy \(failed · [\d.]+ s · exit 0 · output corrisponde a fail_if/);
  assert.match(result.output, /deploy prod eu 2\.3\.1/);
  assert.match(result.output, /✓ rollback[\s\S]*✓ review \(succeeded · prompt/);
  assert.match(result.output, /risultato: failed 2\.3\.1 su prod eu · rollback eseguito, servizio stabile/);
  assert.match(readFileSync(new CommandWorkflowStore(cwd, env).lastRun("ship")!.steps[3]!.log!, "utf8"), /x{9000}\nFINE$/);
  assert.match(readFileSync(join(cwd, "rolled-back.txt"), "utf8"), /deploy prod eu 2\.3\.1\nERROR: health check/);
  assert.equal(prompts[0]!.model, "anthropic/claude-haiku-4-5");
  assert.match(prompts[0]!.prompt, /Deploy di 2\.3\.1 su prod eu fallito con: deploy prod eu 2\.3\.1\nERROR: health check/);
  assert.deepEqual(confirms.map(item => item.action), ["workflow"]);
  assert.match(confirms[0]!.detail, /Input: env=prod eu[\s\S]*4\. review \[prompt\] \(if always\)/);
});

test("senza un modello configurato il passo prompt fallisce con un motivo chiaro", async () => {
  const { call } = setup();
  await call({ action: "create", workflow: { name: "note", description: "Nota", steps: [{ name: "write", prompt: "Scrivi una nota" }] } });
  const result = await call({ action: "run", name: "note", background: false });
  assert.match(result.output, /\u2717 write[\s\S]*nessun modello configurato/);
});

test("le istruzioni degli strumenti indicano al modello lo strumento workflow quando l'utente chiede un workflow", async () => {
  const { COMPACT_TOOL_GUIDANCE } = await import("../src/tools/capabilities.js");
  assert.match(COMPACT_TOOL_GUIDANCE, /Families:[\s\S]{0,200}automation, toolspace/);
  assert.match(COMPACT_TOOL_GUIDANCE, /automation\.workflow, tool workflow[\s\S]*action=create instead of proposing a script, extension or CI pipeline[\s\S]*\/workflow/);
});

test("i passi tool usano gli strumenti interni con i loro permessi e conferme", async () => {
  const deny = (call: ToolCallPart) => call.name === "danger_tool" ? "deny" as const : "none" as const;
  const { call, ctx, confirms } = setup(deny);
  const registry = ctx.tools as ToolRegistry, received: Record<string, unknown>[] = [];
  registry.register({ name: "note_tool", description: "nota", schema: { type: "object", properties: { text: { type: "string" } } },
    handler: async (input, toolCtx) => { if (!await toolCtx.confirm("note_tool", String(input["text"]))) return "negato"; received.push(input); return `nota salvata: ${String(input["text"])}`; } });
  registry.register({ name: "danger_tool", description: "pericoloso", schema: { type: "object", properties: {} }, handler: async () => "mai" });
  const unknown = await call({ action: "create", workflow: { name: "bad", description: "x", steps: [{ name: "a", tool: "no_such_tool" }] } });
  assert.match(unknown.output, /Strumenti sconosciuti nei passi tool: no_such_tool/);
  await call({ action: "create", workflow: { name: "note", description: "Nota", steps: [
    { name: "version", run: `node -e "console.log('v=3.0.1')"`, capture: { V: "v=(\\S+)" } },
    { name: "save", tool: "note_tool", args: { text: "rilascio {{V}}" }, success_if: "salvata" }] } });
  const result = await call({ action: "run", name: "note", background: false });
  assert.match(result.output, /✓ note[\s\S]*✓ save \(succeeded · tool/);
  assert.deepEqual(received, [{ text: "rilascio 3.0.1" }]);
  assert.deepEqual(confirms.map(item => item.action), ["workflow", "note_tool"]);
  assert.match(confirms[0]!.detail, /2\. save \[strumento note_tool\][\s\S]*"text": "rilascio \{\{V\}\}"/);
  await call({ action: "create", workflow: { name: "danger", description: "x", steps: [{ name: "boom", tool: "danger_tool" }] } });
  assert.match((await call({ action: "run", name: "danger", background: false })).output, /negano i passi boom/);
});
