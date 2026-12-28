import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { catalogEntries } from "../src/plugins/catalog-entries.js";
import { installPluginPlan } from "../src/plugins/install-plan.js";
import { inspectPlugin } from "../src/plugins/manifest.js";
import { marketplaceProblems, refreshMarketplace } from "../src/plugins/marketplaces.js";
import { validatePlugin } from "../src/plugins/plugin-validate.js";
import { pluginCandidates, preparePluginSource } from "../src/plugins/sources.js";
import { dependentPlugins, leftoverPluginData, uninstallPlugin, updatePlugin } from "../src/plugins/store.js";

function place(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "talos-catalogo-")); t.after(() => rmSync(root, { recursive: true, force: true }));
  const put = (path: string, value: unknown, mode?: number) => { const file = join(root, path); mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value), mode ? { mode } : {}); };
  const plugin = (path: string, name: string, extra: object = {}) => { put(`${path}/.claude-plugin/plugin.json`, { name, version: "1.0.0", description: "x", ...extra }); put(`${path}/skills/main/SKILL.md`, "---\nname: main\ndescription: x\n---\nx"); return join(root, path); };
  return { root, put, plugin, env: { ...process.env, HOME: root, TALOS_CONFIG_DIR: join(root, "config"), TALOS_NO_GLOBAL_CONFIG: "0" } as NodeJS.ProcessEnv };
}

test("wrong catalog entries are named with the reason and the good ones stay", async t => {
  const { root, put, plugin, env } = place(t);
  plugin("catalogo/buono", "buono"); plugin("catalogo/altro", "nome-vero");
  put("catalogo/.claude-plugin/marketplace.json", { name: "azienda", plugins: [{ name: "buono", source: "./buono" }, { name: "diverso", source: "./altro" }, { name: "assente", source: "./assente" }, { name: "vuoto" },
    { name: "sotto", source: { source: "git-subdir", url: "acme/tutto", path: "./plugins/sotto", ref: "v1" } }, { name: "pacchetto", source: { source: "npm", package: "@acme/plugin", version: "1.2.0" } }, { name: "strano", source: { source: "ftp" } }] });
  const catalog = join(root, "catalogo");
  assert.deepEqual(pluginCandidates(catalog).map(item => [item.label, item.path.replace(root, "").replaceAll("\\", "/")]), [["buono", "/catalogo/buono"], ["nome-vero", "/catalogo/altro"], ["sotto", "https://github.com/acme/tutto.git#v1&path=plugins/sotto"], ["pacchetto", "npm:@acme/plugin@1.2.0"]]);
  assert.deepEqual(catalogEntries(catalog, "x").filter(entry => entry.problem).map(entry => entry.name), ["diverso", "assente", "vuoto", "strano"]);
  const report = validatePlugin(catalog);
  assert.equal(report.success, false);
  assert.deepEqual(report.contents.flatMap(item => item.errors.map(error => error.path)), ["assente", "vuoto", "strano"]);
  await refreshMarketplace(env, catalog, new AbortController().signal);
  assert.match(marketplaceProblems(env, "azienda").map(item => item.problem).join("|"), /si chiama nome-vero.*inesistente.*manca source.*ftp/);
});

test("validate finds missing paths and unknown fields", t => {
  const { plugin } = place(t);
  const wrong = validatePlugin(plugin("rotto", "rotto", { agents: "./agenti", colore: "blu" }));
  assert.deepEqual([wrong.success, wrong.manifest?.errors[0]?.path, wrong.manifest?.warnings[0]?.path], [false, "agents", "colore"]);
  const odd = plugin("strano", "strano", { colore: "blu" });
  assert.deepEqual([validatePlugin(odd).success, validatePlugin(odd, { strict: true }).success], [true, false]);
});

test("commands in subfolders keep the folder in their name", t => {
  const { plugin, put } = place(t), root = plugin("p", "p");
  put("p/commands/rilascio.md", "x"); put("p/commands/db/migra.md", "x");
  assert.deepEqual(inspectPlugin(root).commands.map(command => command.name).sort(), ["db:migra", "rilascio"]);
});

test("a subfolder of a repository and an npm package are downloaded without running their scripts", { skip: process.platform === "win32" }, async t => {
  const { root, put, env } = place(t), log = join(root, "npm.log");
  put("bin/git", "#!/bin/sh\nfor last; do :; done\nmkdir -p \"$last/plugins/sotto/skills\"\n", 0o755);
  put("bin/npm", `#!/bin/sh\necho "$@" > '${log}'\nmkdir -p package/skills\ntar -czf acme.tgz package\nrm -r package\n`, 0o755);
  const tools = { ...env, PATH: join(root, "bin") + ":" + process.env["PATH"] };
  const git = await preparePluginSource("https://github.com/acme/tutto.git#v1&path=plugins/sotto", root, tools);
  assert.ok(git.path.endsWith("plugins/sotto")); git.cleanup(); assert.equal(existsSync(git.path), false);
  await assert.rejects(preparePluginSource("https://github.com/acme/tutto.git#v1&path=plugins/altro", root, tools), /Cartella non trovata/);
  const npm = await preparePluginSource("npm:@acme/plugin@^1.2.0", root, tools);
  assert.ok(existsSync(join(npm.path, "skills"))); npm.cleanup(); assert.equal(existsSync(npm.path), false);
  assert.match((await import("node:fs")).readFileSync(log, "utf8"), /pack @acme\/plugin@\^1\.2\.0 --ignore-scripts/);
  for (const wrong of ["npm:--help", "npm:a b", "npm:acme#registry=http://x"]) await assert.rejects(preparePluginSource(wrong, root, tools), /npm/);
});

test("plugins that need another one are known, and saved data is pointed out after removal", async t => {
  const { root, plugin, put, env } = place(t), ctx = { cwd: root, env, signal: new AbortController().signal, confirm: async () => true };
  await installPluginPlan(env, plugin("base", "base"), true, "Cartella", ctx); await installPluginPlan(env, plugin("app", "app", { dependencies: ["base"] }), true, "Cartella", ctx);
  assert.deepEqual([dependentPlugins(env, "base"), dependentPlugins(env, "app")], [["app"], []]);
  updatePlugin(env, "app", { enabled: false }); assert.deepEqual(dependentPlugins(env, "base"), []);
  put("config/plugins/.data/app/note.json", "{}"); uninstallPlugin(env, "app");
  assert.equal(leftoverPluginData(env, "app"), join(root, "config/plugins/.data/app"));
  assert.equal(leftoverPluginData(env, "base"), undefined);
});
