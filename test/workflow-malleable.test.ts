import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CommandWorkflowStore, executeCommandWorkflow, formatRun, judgeStep, newRun, resolveInputs, validateWorkflow, type StepRunner } from "../src/core/command-workflows.js";
import { quoteFor, fillPlaceholders } from "../src/core/workflow-template.js";

function store() {
  const root = mkdtempSync(join(tmpdir(), "workflow-malleable-"));
  return new CommandWorkflowStore(join(root, "project"), { ...process.env, HOME: root, TALOS_CONFIG_DIR: join(root, "config") });
}

async function execute(definition: unknown, runStep: StepRunner, inputs: Record<string, unknown> = {}) {
  const target = store(), workflow = target.save(validateWorkflow(definition));
  const run = newRun(workflow, "s1", "model", undefined, undefined, resolveInputs(workflow, inputs));
  return { store: target, run: await executeCommandWorkflow(workflow, run, { store: target, runStep, signal: new AbortController().signal }) };
}

const release = {
  name: "release", description: "Rilascio con versione dall'output",
  inputs: [{ name: "env", default: "staging" }, { name: "notes", required: false }],
  steps: [
    { name: "version", run: "node -p \"require('./package.json').version\"", capture: { VERSION: "(\\d+\\.\\d+\\.\\d+)" } },
    { name: "deploy", run: "./deploy.sh {{env}} {{VERSION}}", fail_if: "ERROR|rollback", capture: { URL: "url: (\\S+)" } },
    { name: "smoke", run: "curl -fsS {{URL}}/health", when: "{{URL}}" },
    { name: "rollback", run: "./deploy.sh {{env}} previous", if: "failure" },
    { name: "notify", prompt: "Scrivi l'annuncio per {{VERSION}} su {{env}}. Esito precedente: {{previous.state}}", if: "always" },
  ],
  output: "{{run.state}}: {{VERSION}} su {{env}} ({{URL}})",
};

test("l'output di un passo diventa variabile dei successivi, quotata nei comandi e libera nei prompt", async () => {
  const seen: string[] = [];
  const { run } = await execute(release, async (step, _signal, text) => {
    seen.push(text);
    if (step.name === "version") return { ok: true, output: "1.4.0\n", exitCode: 0 };
    if (step.name === "deploy") return { ok: true, output: "deploying...\nurl: https://staging.shop.test\n", exitCode: 0 };
    if (step.name === "smoke") return { ok: true, output: "ok", exitCode: 0 };
    return { ok: true, output: "Annuncio: 1.4.0 e' su staging" };
  }, { env: "staging" });
  assert.deepEqual(seen, [
    "node -p \"require('./package.json').version\"",
    "./deploy.sh 'staging' '1.4.0'",
    "curl -fsS 'https://staging.shop.test'/health",
    "Scrivi l'annuncio per 1.4.0 su staging. Esito precedente: succeeded",
  ]);
  assert.deepEqual(run.steps.map(step => step.state), ["succeeded", "succeeded", "succeeded", "skipped", "succeeded"]);
  assert.equal(run.steps[3]!.reason, "eseguito solo dopo un fallimento");
  assert.deepEqual(run.vars, { VERSION: "1.4.0", URL: "https://staging.shop.test" });
  assert.equal(run.result, "succeeded: 1.4.0 su staging (https://staging.shop.test)");
  assert.equal(run.steps[4]!.kind, "prompt");
  assert.match(formatRun(run), /risultato: succeeded: 1\.4\.0 su staging/);
});

test("fail_if rende fallito un comando uscito con 0, poi parte il rollback e il resto viene saltato", async () => {
  const { run } = await execute(release, async step => {
    if (step.name === "deploy") return { ok: true, output: "ERROR: migration failed", exitCode: 0 };
    return { ok: true, output: step.name === "version" ? "2.0.0" : "fatto", exitCode: 0 };
  });
  assert.deepEqual(run.steps.map(step => [step.name, step.state]), [["version", "succeeded"], ["deploy", "failed"], ["smoke", "skipped"], ["rollback", "succeeded"], ["notify", "succeeded"]]);
  assert.match(run.steps[1]!.reason!, /fail_if/);
  assert.equal(run.state, "failed");
  assert.equal(run.result, "failed: 2.0.0 su staging ()");
});

test("success_exit_codes e success_if decidono il successo al posto del solo exit code", () => {
  assert.deepEqual(judgeStep({ name: "grep", run: "grep x", success_exit_codes: [0, 1] }, { ok: false, output: "", exitCode: 1 }), { ok: true });
  assert.deepEqual(judgeStep({ name: "grep", run: "grep x", success_exit_codes: [0, 1] }, { ok: false, output: "", exitCode: 2 }), { ok: false, reason: "exit 2" });
  assert.equal(judgeStep({ name: "tests", run: "npm test", success_if: "\\b0 failed" }, { ok: true, output: "12 passed, 3 failed", exitCode: 0 }).ok, false);
  assert.equal(judgeStep({ name: "review", prompt: "Va bene?", success_if: "^APPROVATO" }, { ok: true, output: "APPROVATO: nessun problema" }).ok, true);
});

test("when salta un passo se la variabile e' vuota e il primo passo non vede previous", async () => {
  const { run } = await execute({ name: "opt", description: "Opzionale", inputs: [{ name: "tag", required: false }],
    steps: [{ name: "tag", run: "git tag {{tag}}", when: "{{tag}}" }, { name: "done", run: "echo fine" }] }, async () => ({ ok: true, output: "", exitCode: 0 }));
  assert.deepEqual(run.steps.map(step => step.state), ["skipped", "succeeded"]);
  assert.match(run.steps[0]!.reason!, /when falso/);
  assert.throws(() => validateWorkflow({ name: "bad", description: "x", steps: [{ name: "a", run: "echo {{previous.output}}" }] }), /segnaposto sconosciuti \{\{previous\.output\}\}/);
});

test("la validazione aiuta il modello: riferimenti sconosciuti, input mancanti, regex rotte", () => {
  assert.throws(() => validateWorkflow({ ...release, steps: [{ name: "a", run: "echo {{VERSONE}}" }] }), /\{\{VERSONE\}\}.*disponibili qui: \{\{env\}\}, \{\{notes\}\}/);
  assert.throws(() => validateWorkflow({ ...release, steps: [{ name: "a", run: "x", capture: { V: "(" } }] }), /espressione regolare non valida/);
  assert.throws(() => validateWorkflow({ ...release, steps: [{ name: "a", run: "x", prompt: "y" }] }), /esattamente uno fra run/);
  assert.throws(() => validateWorkflow({ ...release, output: "{{NOPE}}" }), /output: segnaposto sconosciuti/);
  const workflow = validateWorkflow({ name: "need", description: "x", inputs: [{ name: "target", description: "ambiente" }], steps: [{ name: "a", run: "echo {{target}}" }] });
  assert.throws(() => resolveInputs(workflow, {}), /Manca l'input target \(ambiente\)/);
  assert.throws(() => resolveInputs(workflow, { target: "x", extra: 1 }), /non previsti.*extra/);
  assert.deepEqual(resolveInputs(workflow, { target: 3 }), { target: "3" });
});

test("i segnaposto nei comandi non permettono di iniettare altri comandi", () => {
  const hostile = "x'; rm -rf / #";
  assert.equal(fillPlaceholders("echo {{V}}", { V: hostile }, value => quoteFor("bash", value)), "echo 'x'\\''; rm -rf / #'");
  assert.equal(quoteFor("powershell", "it's"), "'it''s'");
});

test("l'output lungo resta completo in un log e nel record c'e' la coda", async () => {
  const long = Array.from({ length: 2000 }, (_, index) => `riga ${index}`).join("\n");
  const { store: target, run } = await execute({ name: "long", description: "x", steps: [{ name: "dump", run: "cat big.log" }] }, async () => ({ ok: true, output: long, exitCode: 0 }));
  const step = run.steps[0]!;
  assert.ok(step.output.length <= 8001 && step.output.startsWith("…"));
  assert.equal(readFileSync(step.log!, "utf8"), long);
  assert.equal(target.readLog(step), long);
});

test("le variabili si catturano anche dal passo fallito e i flag in linea delle regex sono accettati", async () => {
  const { run } = await execute({ name: "cap", description: "x", steps: [
    { name: "deploy", run: "./deploy.sh", fail_if: "(?m)^ERROR", capture: { URL: "url: (\\S+)", ERR: "(?i)^(error.*)$" } },
    { name: "report", run: "echo {{URL}} {{ERR}}", if: "failure" }] },
    async (step, _signal, text) => step.name === "deploy" ? { ok: true, output: "url: https://s.test\nERROR: 502", exitCode: 0 } : { ok: true, output: text, exitCode: 0 });
  assert.deepEqual(run.steps.map(step => step.state), ["failed", "succeeded"]);
  assert.deepEqual(run.vars, { URL: "https://s.test", ERR: "ERROR: 502" });
  assert.equal(run.steps[1]!.command, "echo 'https://s.test' 'ERROR: 502'");
});

test("un passo tool riceve gli args con i segnaposto risolti e il suo output alimenta i passi successivi", async () => {
  const seen: string[] = [];
  const { run } = await execute({ name: "tools", description: "x", inputs: [{ name: "file", default: "package.json" }], steps: [
    { name: "leggi", tool: "read_file", args: { path: "{{file}}", nested: ["{{file}}", 3] }, capture: { VERSION: '"version": "([^"]+)"' } },
    { name: "annota", tool: "memory_save", args: { name: "rilascio", body: "versione {{VERSION}}" } }] },
    async (step, _signal, text) => { seen.push(`${step.tool} ${text}`); return step.tool === "read_file" ? { ok: true, output: '{ "version": "2.1.0" }' } : { ok: true, output: "salvata" }; });
  assert.deepEqual(seen, ['read_file {"path":"package.json","nested":["package.json",3]}', 'memory_save {"name":"rilascio","body":"versione 2.1.0"}']);
  assert.deepEqual(run.steps.map(step => [step.kind, step.state]), [["tool", "succeeded"], ["tool", "succeeded"]]);
  assert.equal(run.steps[1]!.command, 'memory_save {"name":"rilascio","body":"versione 2.1.0"}');
  assert.throws(() => validateWorkflow({ name: "x", description: "x", steps: [{ name: "a", tool: "workflow", args: { action: "run" } }] }), /non avvia altri workflow/);
  assert.throws(() => validateWorkflow({ name: "x", description: "x", steps: [{ name: "a", tool: "read_file", args: { path: "{{NOPE}}" } }] }), /args: segnaposto sconosciuti/);
  assert.throws(() => validateWorkflow({ name: "x", description: "x", steps: [{ name: "a", run: "ls", args: {} }] }), /solo per i passi tool/);
});
