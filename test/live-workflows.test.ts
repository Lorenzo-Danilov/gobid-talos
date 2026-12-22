import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bootstrap } from "../src/core/bootstrap.js";
import { CommandWorkflowStore, validateWorkflow } from "../src/core/command-workflows.js";
import { liveHost, type LiveWiring } from "../src/tui/live-wiring.js";

async function terminal() {
  const cwd = mkdtempSync(join(tmpdir(), "talos-live-wf-"));
  const env = { ...process.env, HOME: cwd, TALOS_CONFIG_DIR: join(cwd, "config"), TALOS_NO_GLOBAL_CONFIG: "1", TALOS_DEFAULT_TRUST: "deny",
    TALOS_MODELS_DEV: "0", TALOS_WORKSPACE_SESSIONS: "0", TALOS_CTX_LEARN: "0", TALOS_AUTO_TITLE: "0" };
  const harness = await bootstrap({ cwd, env });
  new CommandWorkflowStore(cwd, harness.env).save(validateWorkflow({ name: "prova", description: "Due passi",
    inputs: [{ name: "dove", required: true }], steps: [{ name: "uno", run: "echo {{dove}}" }, { name: "due", run: "exit 3" }] }, "user"));
  const wiring = {
    harness: () => harness, input: () => undefined, sessions: () => ({ list: () => [], get: () => undefined }),
    nav: { host: () => ({ harnessFor: () => undefined, ids: () => [] }) },
    model: () => "m", permissions: () => "normal", colors: () => ({ background: [0, 0, 0], foreground: [1, 1, 1] }),
  } as unknown as LiveWiring;
  return { host: liveHost(wiring), harness, close: () => { harness.dispose(); rmSync(cwd, { recursive: true, force: true }); } };
}

test("il terminale elenca i workflow del progetto e avvia /workflow:<nome> con i passi nelle esecuzioni della scheda", async (t) => {
  const live = await terminal();
  t.after(live.close);
  const listed = live.host.workflows!("main");
  assert.deepEqual(listed.workflows.map((w) => [w.name, w.steps, w.inputs]), [["prova", 2, ["dove"]]]);
  assert.deepEqual(listed.runs, []);
  await assert.rejects(live.host.runWorkflow!("main", "/workflow"), /indica il workflow/);
  const started = await live.host.runWorkflow!("main", "/workflow:prova dove=qui");
  assert.equal(started.workflow, "prova");
  let run = live.host.workflows!("main").runs[0];
  for (let i = 0; i < 200 && run?.state === "running"; i++) {
    await new Promise((resolve) => setTimeout(resolve, 20));
    run = live.host.workflows!("main").runs[0];
  }
  assert.equal(run?.id, started.run);
  assert.equal(run?.state, "failed");
  assert.match(run!.text, /^▶ prova · 2 passi\n✓ 1\. uno/);
  assert.match(run!.text, /✗ 2\. due \(.*exit 3/);
  assert.match(run!.text, /✗ failed$/);
  assert.deepEqual(run!.steps.map((step) => [step.name, step.state, step.output.trim(), step.exit_code]), [["uno", "succeeded", "qui", 0], ["due", "failed", "(uscita 3)", 3]]);
});
