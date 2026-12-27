import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { CommandWorkflowStore, newRun, validateWorkflow } from "../src/core/command-workflows.js";
import { defaultSessionDir, projectStateDir } from "../src/core/env-paths.js";
import { rememberProjectFolder } from "../src/core/project-folders.js";
import { runEnterpriseOperation } from "../src/enterprise/catalog.js";
import type { ShownWorkflow } from "../src/enterprise/workflows.js";

const definition = (name: string, run = "echo ok") => ({ name, description: "Prova " + name, steps: [{ name: "passo", run }] });

test("workflows of every project are listed with their steps and last run", async t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "talos-workflow-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env: NodeJS.ProcessEnv = { HOME: root, TALOS_CONFIG_DIR: join(root, ".talos") };
  const ids = ["uno", "due"].map(name => {
    const folder = join(root, name), sessions = defaultSessionDir(folder, env);
    mkdirSync(folder);
    mkdirSync(sessions, { recursive: true });
    rememberProjectFolder({ cwd: folder, sessionDir: sessions }, env);
    new CommandWorkflowStore(folder, env).save(validateWorkflow(definition("deploy", "echo " + name)));
    return basename(projectStateDir(folder, env));
  });
  const store = new CommandWorkflowStore(join(root, "uno"), env);
  store.saveRun({ ...newRun(store.read("deploy")!, "s", "user"), state: "succeeded" });
  const list = async (fields = {}) => (await runEnterpriseOperation(env, { operation: "workflows.list", ...fields }) as { workflows: readonly ShownWorkflow[] }).workflows;

  const all = await list();
  assert.deepEqual(all.map(({ project, steps }) => [project, steps[0]!.text]).toSorted(), [[ids[0], "echo uno"], [ids[1], "echo due"]].toSorted());
  assert.deepEqual((await list({ project: ids[0] })).map(({ name, last }) => [name, last?.state]), [["deploy", "succeeded"]]);
  assert.equal((await list({ project: ids[1] }))[0]!.last, undefined);

  const packed = (folder: string, skill: string, name: string): void => {
    const place = join(folder, ".talos", "skills", skill);
    mkdirSync(join(place, "workflows"), { recursive: true });
    writeFileSync(join(place, "SKILL.md"), `---\nname: ${skill}\ndescription: Prova\n---\n\nTesto\n`);
    writeFileSync(join(place, "workflows", name + ".json"), JSON.stringify(definition(name)));
  };
  packed(join(root, "uno"), "rilascio", "pubblica");
  packed(root, "personale", "pulizia");
  assert.equal((await list({ project: ids[0] })).length, 1);
  await runEnterpriseOperation(env, { operation: "projects.trust", project: ids[0], trusted: true });
  assert.deepEqual((await list({ project: ids[0] })).map(({ name, skill }) => [name, skill]), [["deploy", undefined], ["pubblica", "rilascio"]]);
  assert.deepEqual((await list()).filter(({ name }) => name === "pulizia").map(({ project, skill }) => [project, skill]), [[undefined, "personale"]]);
});
