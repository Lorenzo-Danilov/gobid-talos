import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CommandWorkflowStore, commandWorkflowJobs, executeCommandWorkflow, formatRun, newRun, validateWorkflow, type StepRunner } from "../src/core/command-workflows.js";
import { projectStateDir } from "../src/core/env-paths.js";

function sandbox() {
  const root = mkdtempSync(join(tmpdir(), "command-workflows-"));
  const cwd = join(root, "project"), env = { ...process.env, HOME: root, TALOS_CONFIG_DIR: join(root, "config") };
  return { cwd, env, store: new CommandWorkflowStore(cwd, env) };
}

const deploy = { name: "deploy-staging", description: "Build, test e deploy in staging", steps: [
  { name: "build", run: "npm run build" },
  { name: "test", run: "npm test", timeout_seconds: 900 },
  { name: "deploy", run: "set -e\n./scripts/deploy.sh staging", shell: "bash", vault_env: { DEPLOY_TOKEN: "STAGING_TOKEN" } },
] };

test("i workflow si salvano nella cartella di progetto di Talos, non nel repository", () => {
  const { cwd, env, store } = sandbox();
  const saved = store.save(validateWorkflow(deploy));
  assert.equal(saved.created_by, "model");
  assert.equal(store.directory, join(projectStateDir(cwd, env), "workflows"));
  assert.ok(existsSync(join(store.directory, "deploy-staging.json")));
  assert.equal(existsSync(join(cwd, ".talos")), false);
  assert.deepEqual(store.read("deploy-staging")?.steps.map(step => step.name), ["build", "test", "deploy"]);
  assert.deepEqual(store.list().workflows.map(workflow => workflow.name), ["deploy-staging"]);
  assert.equal(store.delete("deploy-staging"), true);
  assert.equal(store.read("deploy-staging"), undefined);
});

test("la validazione rifiuta nomi, passi e campi non sicuri con un messaggio utile", () => {
  assert.throws(() => validateWorkflow({ ...deploy, name: "../etc" }), /Nome workflow non valido/);
  assert.throws(() => validateWorkflow({ ...deploy, steps: [] }), /almeno un passo/);
  assert.throws(() => validateWorkflow({ ...deploy, steps: [{ name: "a", run: "x" }, { name: "a", run: "y" }] }), /duplicato/);
  assert.throws(() => validateWorkflow({ ...deploy, steps: [{ name: "a", run: "x", unsandboxed: true }] }), /campi non previsti unsandboxed/);
  assert.throws(() => validateWorkflow({ ...deploy, steps: [{ name: "a", run: "x", vault_env: { TOKEN: "sk-live-value" } }] }), /solo nomi/);
  assert.throws(() => validateWorkflow({ ...deploy, steps: [{ name: "a", run: "x", timeout_seconds: 0 }] }), /da 1 a 3600/);
});

test("un file non valido viene segnalato senza nascondere gli altri workflow", () => {
  const { store } = sandbox();
  store.save(validateWorkflow(deploy));
  writeFileSync(join(store.directory, "broken.json"), "{");
  const inventory = store.list();
  assert.deepEqual(inventory.workflows.map(workflow => workflow.name), ["deploy-staging"]);
  assert.match(inventory.errors[0]!, /^broken\.json:/);
});

test("l'esecuzione registra l'esito di ogni passo e si ferma al primo fallimento", async () => {
  const { store } = sandbox();
  const workflow = store.save(validateWorkflow(deploy));
  const seen: string[] = [], updates: string[] = [];
  const runStep: StepRunner = async step => {
    seen.push(step.name);
    return step.name === "test" ? { ok: false, output: "1 test fallito\n(uscita 1)", exitCode: 1 } : { ok: true, output: "ok", exitCode: 0 };
  };
  const run = await executeCommandWorkflow(workflow, newRun(workflow, "s1", "user"), { store, runStep, signal: new AbortController().signal,
    onUpdate: current => updates.push(current.steps.map(step => step.state[0]).join("")) });
  assert.deepEqual(seen, ["build", "test"]);
  assert.equal(run.state, "failed");
  assert.deepEqual(run.steps.map(step => step.state), ["succeeded", "failed", "skipped"]);
  assert.equal(run.steps[1]!.exit_code, 1);
  assert.ok(updates.includes("rpp") && updates.includes("srp"));
  assert.deepEqual(store.readRun(run.id)?.steps.map(step => step.state), ["succeeded", "failed", "skipped"]);
  assert.match(formatRun(run), /✓ build[\s\S]*✗ test[\s\S]*1 test fallito[\s\S]*– deploy/);
});

test("continue_on_error prosegue ma il workflow resta fallito", async () => {
  const { store } = sandbox();
  const workflow = store.save(validateWorkflow({ name: "lint-all", description: "Controlli", steps: [
    { name: "lint", run: "npm run lint", continue_on_error: true }, { name: "types", run: "npm run typecheck" }] }));
  const run = await executeCommandWorkflow(workflow, newRun(workflow, "s1", "model"), { store, signal: new AbortController().signal,
    runStep: async step => ({ ok: step.name !== "lint", output: "" }) });
  assert.deepEqual(run.steps.map(step => step.state), ["failed", "succeeded"]);
  assert.equal(run.state, "failed");
});

test("fermare un workflow interrompe il passo in corso e salta i successivi", async () => {
  const { store } = sandbox();
  const workflow = store.save(validateWorkflow(deploy));
  const run = newRun(workflow, "s1", "user");
  let release: () => void = () => {};
  const started = new Promise<void>(done => { release = done; });
  const pending = commandWorkflowJobs.start(workflow, run, { store, runStep: (step, signal) => new Promise(done => {
    release();
    signal.addEventListener("abort", () => done({ ok: false, output: "interrotto" }), { once: true });
  }) });
  await started;
  assert.equal(commandWorkflowJobs.running(run.id), true);
  assert.throws(() => commandWorkflowJobs.start(workflow, newRun(workflow, "s1", "user"), { store, runStep: async () => ({ ok: true, output: "" }) }), /gia' in esecuzione/);
  assert.equal(commandWorkflowJobs.stop(run.id), true);
  const finished = await pending;
  assert.equal(finished.state, "stopped");
  assert.deepEqual(finished.steps.map(step => step.state), ["stopped", "skipped", "skipped"]);
  assert.equal(commandWorkflowJobs.running(run.id), false);
});

test("un'esecuzione rimasta aperta da un processo terminato risulta interrotta", () => {
  const { store } = sandbox();
  const workflow = store.save(validateWorkflow(deploy));
  const orphan = { ...newRun(workflow, "s1", "user"), pid: 2 ** 22 + 12345 };
  store.saveRun({ ...orphan, steps: orphan.steps.map((step, index) => index === 0 ? { ...step, state: "running" } : step) });
  const settled = store.readRun(orphan.id)!;
  assert.equal(settled.state, "interrupted");
  assert.deepEqual(settled.steps.map(step => step.state), ["stopped", "skipped", "skipped"]);
});

test("lo storico tiene le ultime esecuzioni di ogni workflow", async () => {
  const { store } = sandbox();
  const workflow = store.save(validateWorkflow({ name: "ping", description: "Ping", steps: [{ name: "echo", run: "echo ok" }] }));
  for (let index = 0; index < 23; index++) {
    await executeCommandWorkflow(workflow, newRun(workflow, "s1", "user", undefined, new Date(Date.UTC(2026, 0, 1, 0, 0, index))), { store, signal: new AbortController().signal, runStep: async () => ({ ok: true, output: "ok" }) });
  }
  const runs = store.runs("ping");
  assert.equal(runs.length, 20);
  assert.equal(store.lastRun("ping")?.started_at, "2026-01-01T00:00:22.000Z");
});
