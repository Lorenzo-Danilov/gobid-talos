import { test } from "node:test";
import assert from "node:assert/strict";
import { newRun, validateWorkflow, type CommandWorkflowRun } from "../src/core/command-workflows.js";
import { runSummary, stepOption, workflowRow } from "../src/tui/command-workflows-menu.js";
import { BUILTIN_COMMANDS } from "../src/tui/commands.js";
import { getLanguage, setLanguage, tr } from "../src/tui/i18n.js";

const workflow = validateWorkflow({ name: "deploy-prod", description: "Deploy in produzione", steps: [
  { name: "build", run: "npm run build" }, { name: "migrate", run: "npm run migrate" }, { name: "deploy", run: "./deploy.sh prod\necho fatto" }] });

function finished(): CommandWorkflowRun {
  const run = newRun(workflow, "s1", "user", "run-1", new Date("2026-12-11T10:00:00Z"));
  return { ...run, state: "failed", ended_at: "2026-12-11T10:01:00Z", steps: [
    { ...run.steps[0]!, state: "succeeded", duration_ms: 4200, exit_code: 0, output: "ok" },
    { ...run.steps[1]!, state: "failed", duration_ms: 900, exit_code: 2, output: "migration 42 failed" },
    { ...run.steps[2]!, state: "skipped" }] };
}

test("ogni passo mostra simbolo, esito, durata, uscita e comando", () => {
  const original = getLanguage();
  try {
    setLanguage("it");
    const rows = finished().steps.map(stepOption);
    assert.deepEqual(rows.map(row => row.label), ["✓ 1. build", "✗ 2. migrate", "– 3. deploy"]);
    assert.equal(rows[0]!.detail, "riuscito · 4.2 s · uscita 0 · npm run build");
    assert.equal(rows[1]!.tone, "error");
    assert.equal(rows[0]!.tone, "success");
    assert.equal(rows[2]!.detail, "saltato · ./deploy.sh prod");
  } finally { setLanguage(original); }
});

test("l'elenco riassume l'ultima esecuzione nella lingua dell'utente", () => {
  const original = getLanguage();
  try {
    const expected: Record<string, [string, string]> = {
      it: ["3 passi", "fallito: migrate"], en: ["3 steps", "failed: migrate"],
      es: ["3 pasos", "falló: migrate"], de: ["3 Schritte", "fehlgeschlagen: migrate"],
    };
    for (const [language, [steps, failure]] of Object.entries(expected)) {
      setLanguage(language as "it");
      const row = workflowRow(workflow, finished());
      assert.ok(row.detail.startsWith(`Deploy in produzione · ${steps} · ✗ ${tr("fallito", "failed")} · 1/${steps} · ${failure} · `), `${language}: ${row.detail}`);
      assert.equal(row.tone, "error");
    }
    setLanguage("it");
    assert.match(workflowRow(workflow, undefined).detail, /3 passi · mai eseguito$/);
    const running = { ...finished(), state: "running" as const, steps: finished().steps.map((step, index) => index === 1 ? { ...step, state: "running" as const } : step) };
    assert.match(runSummary(running), /^• in corso · 1\/3 passi · /);
  } finally { setLanguage(original); }
});

test("/workflow e' l'unico comando dei workflow: /workflows e' un alias dello stesso pannello", async () => {
  const workflowCommand = BUILTIN_COMMANDS.find(command => command.name === "workflow");
  assert.ok(workflowCommand);
  assert.match(workflowCommand.desc, /workflow/i);
  assert.deepEqual(workflowCommand.aliases, ["workflows"]);
  assert.equal(BUILTIN_COMMANDS.filter(command => /^workflows?$/.test(command.name)).length, 1);
  const { readFileSync } = await import("node:fs");
  const repl = readFileSync(new URL("../src/tui/repl.ts", import.meta.url), "utf8");
  assert.match(repl, /case "workflow": case "workflows": \{ const input = await \(await loadCommandWorkflowsMenu\(\)\)\.showCommandWorkflowsMenu/);
});

test("il pannello mostra motivo, passi prompt, condizioni, variabili e risultato", async () => {
  const { conditionLabel, outcomeRows } = await import("../src/tui/command-workflows-menu.js");
  const original = getLanguage();
  try {
    setLanguage("it");
    const run = finished();
    const judged = { ...run, vars: { VERSION: "1.4.0" }, result: "failed: 1.4.0", steps: run.steps.map((step, index) => index === 1 ? { ...step, exit_code: 0, reason: "output corrisponde a fail_if /ERROR/" } : index === 2 ? { ...step, kind: "prompt" as const, state: "succeeded" as const, command: "Riassumi" } : step) };
    assert.match(stepOption(judged.steps[1]!, 1).detail, /^fallito · 0\.9 s · uscita 0 · output corrisponde a fail_if \/ERROR\/ · npm run migrate$/);
    assert.doesNotMatch(stepOption(finished().steps[1]!, 1).detail, /exit 2/);
    assert.match(stepOption(judged.steps[2]!, 2).detail, /^riuscito · prompt · Riassumi$/);
    assert.deepEqual(outcomeRows(judged).map(row => [row.label, row.detail]), [["Risultato", "failed: 1.4.0"], ["Variabili", "VERSION=1.4.0"]]);
    assert.equal(conditionLabel({ name: "rb", run: "x", if: "failure", capture: { A: "a" } }), "solo se un passo fallisce · cattura A");
    setLanguage("de");
    assert.equal(conditionLabel({ name: "x", run: "x", if: "always" }), "immer");
  } finally { setLanguage(original); }
});
