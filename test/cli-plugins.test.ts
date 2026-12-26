import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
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
