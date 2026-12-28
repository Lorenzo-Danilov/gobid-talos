import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { CliArgumentError } from "../src/core/cli-args.js";
import { refreshMarketplace } from "../src/plugins/marketplaces.js";
import { installedPlugins } from "../src/plugins/store.js";
import { runPluginCommand } from "../src/tui/cli-plugins.js";

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "talos-cli-plugins-")), env = { HOME: root, TALOS_CONFIG_DIR: join(root, "config"), PATH: process.env["PATH"] } as NodeJS.ProcessEnv;
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "config"));
  const put = (path: string, value: unknown) => { const file = join(root, path); mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value)); };
  const plugin = (path: string, name: string, version = "1.0.0") => {
    put(`${path}/.claude-plugin/plugin.json`, { name, version, description: "Demo" });
    put(`${path}/skills/hello/SKILL.md`, `---\nname: hello\ndescription: x\n---\n${version}\n`);
  };
  const run = async (argv: readonly string[], answer = "y", interactive = true) => {
    const out: string[] = [], asked: string[] = [];
    const code = await runPluginCommand(argv, { env, cwd: root, columns: 140, tr: (_it, en, values) => en.replace(/\{(\w+)\}/g, (_all, key: string) => String(values?.[key])), write: text => { out.push(text); }, warn: text => { out.push(text); } },
      { interactive, browser: false, open: async () => {}, ask: async label => { asked.push(label); return answer; } });
    return { code, out: out.join("\n"), asked };
  };
  const state = () => installedPlugins(env).map(item => [item.name, item.enabled]);
  return { root, env, put, plugin, run, state };
}

test("a plugin is installed, disabled, enabled and removed, each time after a yes", async t => {
  const { plugin, run, state } = fixture(t);
  plugin("demo", "demo");
  const refused = await run(["install", "./demo"], "");
  assert.equal(refused.code, 1); assert.deepEqual(state(), []); assert.match(refused.out, /demo · 1\.0\.0/); assert.match(refused.asked[0]!, /run code/);
  assert.equal((await run(["install", "./demo"])).code, 0); assert.deepEqual(state(), [["demo", true]]);
  assert.match((await run(["list"])).out, /demo +1\.0\.0 +enabled/);
  assert.equal((await run(["disable", "demo"], "", false)).code, 0); assert.deepEqual(state(), [["demo", false]]);
  assert.equal((await run(["enable", "demo"], "n")).code, 1); assert.deepEqual(state(), [["demo", false]]);
  assert.equal((await run(["enable", "demo"])).code, 0); assert.deepEqual(state(), [["demo", true]]);
  assert.equal((await run(["remove", "demo"], "n")).code, 1); assert.deepEqual(state(), [["demo", true]]);
  assert.equal((await run(["remove", "demo"])).code, 0); assert.deepEqual(state(), []);
});

test("without a terminal nothing that runs code or deletes files happens", async t => {
  const { plugin, run, state } = fixture(t);
  plugin("demo", "demo");
  assert.equal((await run(["install", "./demo"], "y", false)).code, 1); assert.deepEqual(state(), []);
  await run(["install", "./demo", "--disabled"]); assert.deepEqual(state(), [["demo", false]]);
  for (const action of ["enable", "remove", "update"]) assert.equal((await run([action, "demo"], "y", false)).code, 1);
  assert.deepEqual(state(), [["demo", false]]);
});

test("a folder with several plugins asks which one, and updates come from the catalog", async t => {
  const { root, env, put, plugin, run, state } = fixture(t);
  plugin("market/one", "one"); plugin("market/two", "two");
  put("market/.claude-plugin/marketplace.json", { name: "shop", plugins: [{ name: "one", source: "./one" }, { name: "two", source: "./two" }] });
  const several = await run(["install", "./market"]);
  assert.equal(several.code, 1); assert.match(several.out, /one, two/);
  await refreshMarketplace(env, join(root, "market"), new AbortController().signal);
  assert.equal((await run(["install", "one@shop"])).code, 0); assert.deepEqual(state(), [["one", true]]);
  assert.match((await run(["update"])).out, /already up to date/);
  plugin("market/one", "one", "2.0.0");
  assert.match((await run(["update", "one"], "n")).out, /one: /);
  assert.match((await run(["list"])).out, /one +1\.0\.0/);
  assert.match((await run(["update", "one"])).out, /1\.0\.0 → 2\.0\.0/);
  await assert.rejects(run(["install", "ghost@shop"]), CliArgumentError);
  await assert.rejects(run(["remove", "ghost"]), CliArgumentError);
  await assert.rejects(run(["install", "./market", "--force"]), CliArgumentError);
});

test("company rules on catalogs also stop installs from the terminal", async t => {
  const { env, put, plugin, run, state } = fixture(t);
  plugin("demo", "demo"); put("managed.json", { allowedMarketplaces: ["acme/*"] });
  env["TALOS_MANAGED_PERMISSIONS"] = join(env["HOME"]!, "managed.json");
  const refused = await run(["install", "./demo"]);
  assert.equal(refused.code, 1); assert.match(refused.out, /regole aziendali/); assert.deepEqual(state(), []);
});

test("details, options, new plugins and version tags work from the terminal", async t => {
  const { root, env, put, plugin, run } = fixture(t);
  plugin("demo", "demo");
  put("demo/.claude-plugin/plugin.json", { name: "demo", version: "1.0.0", description: "Demo", displayName: "La mia demo", userConfig: { lingua: { type: "string", description: "Lingua" }, chiave: { type: "string", sensitive: true } } });
  await run(["install", "./demo"]);
  assert.match((await run(["details", "demo"], "", false)).out, /La mia demo \(demo\) · 1\.0\.0[\s\S]*(?:tokens in every chat|token in ogni chat)/);
  const data = JSON.parse((await run(["details", "demo", "--json"], "", false)).out);
  assert.deepEqual([data.displayName, data.options, data.tokens.always > 0], ["La mia demo", ["lingua", "chiave"], true]);
  assert.match((await run(["configure", "demo"], "", false)).out, /lingua +not set/);
  assert.equal((await run(["configure", "demo", "lingua=it"])).code, 0);
  await assert.rejects(run(["configure", "demo", "chiave=segreto"]), CliArgumentError);
  await assert.rejects(run(["configure", "demo", "altro=1"]), CliArgumentError);
  assert.equal(installedPlugins(env)[0]!.options["lingua"], "it");
  assert.match((await run(["init", "nuovo", "--description", "Prova"], "", false)).out, /nuovo created/);
  assert.equal((await run(["init", "nuovo"], "", false)).code, 1);
  const git = (...args: string[]) => execFileSync("git", args, { cwd: join(root, "nuovo"), encoding: "utf8" });
  git("init", "-q"); assert.match((await run(["tag", "nuovo"])).out, /commit them first/);
  git("add", "."); git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "-m", "x");
  assert.match((await run(["tag", "nuovo"])).out, /Created nuovo--v1\.0\.0/); assert.equal(git("tag").trim(), "nuovo--v1.0.0");
  assert.match((await run(["tag", "nuovo"])).out, /already exists/);
});

test("catalogs are managed from the terminal, renamed plugins are followed and removed ones explained", async t => {
  const { put, plugin, run, state } = fixture(t), catalog = (plugins: string[], renames: object = {}) => put("market/.claude-plugin/marketplace.json", { name: "shop", plugins: plugins.map(name => ({ name, source: "./" + name })), renames });
  for (const name of ["vecchio", "nuovo", "perso"]) plugin("market/" + name, name);
  catalog(["vecchio", "perso"]);
  assert.equal((await run(["catalog", "add", "./market"], "n")).code, 1); assert.match((await run(["catalog"], "", false)).out, /No saved catalogs/);
  assert.equal((await run(["catalog", "add", "./market"])).code, 0); assert.match((await run(["catalog", "list"], "", false)).out, /shop +2 plugins/);
  await run(["install", "vecchio@shop"]); await run(["install", "perso@shop"]);
  catalog(["nuovo"], { vecchio: "nuovo", perso: null });
  assert.match((await run(["update"])).out, /vecchio ora si chiama nuovo: installa nuovo@shop/);
  assert.match((await run(["update", "perso"])).out, /tolto dal catalogo shop/);
  put("market/nuovo/.claude-plugin/plugin.json", { name: "nuovo", version: "1.0.0", description: "x", defaultEnabled: false });
  assert.match((await run(["install", "vecchio@shop"])).out, /starts turned off/);
  assert.deepEqual(state().find(([name]) => name === "nuovo"), ["nuovo", false]);
  assert.equal((await run(["catalog", "remove", "shop"])).code, 0); await assert.rejects(run(["catalog", "remove", "shop"]), CliArgumentError);
});
