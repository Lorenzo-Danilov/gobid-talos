import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultSessionDir, projectStateDir } from "../src/core/env-paths.js";
import { rememberProjectFolder } from "../src/core/project-folders.js";
import { runEnterpriseOperation } from "../src/enterprise/catalog.js";

interface Part { readonly name: string; readonly origin: string; readonly active: boolean; readonly editable: boolean; readonly project?: string; readonly invalid?: boolean }

test("agents and skills of every place are listed with their origin, and skills of other apps can be imported", async t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "talos-parti-"))), folder = join(root, "progetto"), env: NodeJS.ProcessEnv = { HOME: root, TALOS_CONFIG_DIR: join(root, ".talos") };
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const put = (path: string, text: string): void => { mkdirSync(join(root, path, ".."), { recursive: true }); writeFileSync(join(root, path), text); };
  const text = (name: string): string => `---\nname: ${name}\ndescription: Prova ${name}\n---\nFai ${name}.\n`;
  put(".talos/agents/mio.md", text("mio"));
  put(".talos/agents/rotto.md", "senza intestazione");
  put(".claude/agents/altro.md", text("altro"));
  put("progetto/.talos/agents/locale.md", text("locale"));
  put(".talos/skills/personale/SKILL.md", text("personale"));
  put(".claude/skills/esterna/SKILL.md", text("esterna"));
  put("progetto/.talos/skills/del-progetto/SKILL.md", text("del-progetto"));
  mkdirSync(projectStateDir(folder, env), { recursive: true });
  rememberProjectFolder({ cwd: folder, sessionDir: defaultSessionDir(folder, env) }, env);
  const run = <T>(operation: string, fields = {}) => runEnterpriseOperation(env, { operation, ...fields }) as Promise<T>;
  const { agents } = await run<{ agents: Part[] }>("agents.list"), agent = (name: string) => agents.find(item => item.name === name)!;
  assert.deepEqual(["mio", "altro", "locale", "Explore"].map(name => [agent(name).origin, agent(name).editable, agent(name).active]), [["user", true, true], ["user", false, true], ["project", true, false], ["builtin", false, true]]);
  assert.equal(agent("rotto.md").invalid, true);
  const overview = () => run<{ skills: Part[]; importable: { name: string; app: string }[] }>("skills.overview"), before = await overview(), local = before.skills.find(({ name }) => name === "del-progetto")!;
  assert.deepEqual(before.skills.map(({ name, origin, active }) => [name, origin, active]), [["personale", "user", true], ["del-progetto", "project", false]]);
  assert.deepEqual(before.importable.map(({ name, app }) => [name, app]), [["esterna", "Claude Code"]]);
  await run("projects.trust", { project: local.project, trusted: true });
  await run("skills.import", { name: "esterna", app: "Claude Code" });
  const after = await overview();
  assert.ok(existsSync(join(root, ".talos/skills/esterna/SKILL.md")));
  assert.deepEqual([after.importable, after.skills.every(({ active }) => active)], [[], true]);
  await assert.rejects(run("skills.import", { name: "esterna", app: "Claude Code" }), { code: "conflict" });
  await assert.rejects(run("skills.import", { name: "../fuori", app: "Claude Code" }), { code: "not_found" });
});
