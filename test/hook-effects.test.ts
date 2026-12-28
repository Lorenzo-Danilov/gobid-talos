import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { runTurn } from "../src/core/agent.js";
import { bootstrap } from "../src/core/bootstrap.js";
import type { AgentEvent, ToolHandlerOutput } from "../src/core/types.js";
import { installPluginPlan } from "../src/plugins/install-plan.js";
import { refreshMarketplace } from "../src/plugins/marketplaces.js";
import { installedPlugins, installedPluginRoot } from "../src/plugins/store.js";
import { updateInstalledPlugin } from "../src/plugins/update.js";
import { inspectPlugin } from "../src/plugins/manifest.js";
import { createModelControl } from "../src/rpc/model-control.js";
import { discoverSkills } from "../src/skills/skills.js";

const signal = () => new AbortController().signal;
const READ = "let s='';process.stdin.on('data',c=>s+=c);process.stdin.on('end',()=>{const e=JSON.parse(s);";

async function session(t: TestContext) {
  const cwd = mkdtempSync(join(tmpdir(), "talos-hook-effects-"));
  const env = { ...process.env, HOME: cwd, USERPROFILE: cwd, TALOS_CONFIG_DIR: join(cwd, "config"), TALOS_NO_GLOBAL_CONFIG: "0", TALOS_WORKSPACE_SESSIONS: "0", TALOS_AUTO_TITLE: "0", TALOS_MODELS_DEV: "0", TALOS_CTX_LEARN: "0", TALOS_DEFAULT_TRUST: "deny" };
  const harness = await bootstrap({ cwd, env });
  t.after(() => { harness.dispose?.(); rmSync(cwd, { recursive: true, force: true }); });
  const hook = async (event: string, code: string, extra: Record<string, unknown> = {}) => {
    const output = await harness.tools.get("hook_create")!.handler({ id: event.toLowerCase(), event, command: process.execPath, args: ["-e", code], ...extra }, { cwd, env, signal: signal(), confirm: async () => true }) as ToolHandlerOutput;
    assert.notEqual(output.isError, true, output.output);
  };
  const turn = async (steps: number, extra: object = {}) => {
    const events: AgentEvent[] = [], seen: string[] = [];
    const provider = { id: "fixture", models: [], complete: async (request: unknown) => {
      seen.push(JSON.stringify(request));
      return seen.length <= steps ? { text: "", stopReason: "tool_use" as const, toolCalls: [{ type: "tool_call" as const, id: `c${seen.length}`, name: "prova", input: { file: "a.txt" } }] } : { text: "Fatto", stopReason: "end" as const, toolCalls: [] };
    } };
    await runTurn({ ...harness.deps(async () => true), provider, ...extra } as never, "Lavora", event => events.push(event), signal());
    return { events, seen };
  };
  const tool = (fails: boolean) => harness.tools.register({ name: "prova", description: "Prova", schema: { type: "object" }, handler: async () => ({ output: "esito", isError: fails }) }, true);
  return { cwd, env, harness, hook, turn, tool };
}

test("a hook after a tool sees its input, and its remarks on a failure reach the model", async t => {
  const { hook, turn, tool } = await session(t);
  await hook("PostToolUse", READ + "console.error('visto '+e.tool_input.file);process.exit(2)})");
  await hook("PostToolUseFailure", READ + "console.error('fallito su '+e.tool_input.file);process.exit(2)})");
  tool(false); assert.match((await turn(1)).seen[1]!, /visto a\.txt/);
  tool(true); assert.match((await turn(1)).seen[1]!, /fallito su a\.txt/);
});

test("a hook on the whole batch can stop the work before the next model call", async t => {
  const { hook, turn, tool } = await session(t);
  tool(false); await hook("PostToolBatch", "console.error('basta cosi');process.exit(2)");
  const { events, seen } = await turn(3);
  assert.equal(seen.length, 1);
  assert.ok(events.some(event => event.type === "error" && /PostToolBatch: basta cosi/.test(event.message)));
  assert.equal(events.some(event => event.type === "done"), false);
});

test("a hook on the end of a sub agent sends it back to work, once per end", async t => {
  const { cwd, hook, turn } = await session(t), log = join(cwd, "fine.txt");
  await hook("SubagentStop", `const fs=require('node:fs');const f=${JSON.stringify(log)};const first=!fs.existsSync(f);fs.appendFileSync(f,'x');if(first){console.error('manca la verifica');process.exit(2)}`);
  const { events, seen } = await turn(0, { kingdom: { id: "team", self: "worker", isolated: true, peers: [] } });
  assert.equal(seen.length, 2);
  assert.match(seen[1]!, /manca la verifica/);
  assert.equal((await import("node:fs")).readFileSync(log, "utf8"), "xx");
  assert.equal(events.filter(event => event.type === "done").length, 1);
});

test("a hook can refuse a model change and undo a settings change", async t => {
  const { harness, hook } = await session(t);
  harness.providers.register({ id: "fixture", models: ["uno", "due"], complete: async () => ({ text: "", stopReason: "end", toolCalls: [] }) } as never);
  harness.setModel("fixture/uno");
  await hook("PreModelSwitch", READ + "if(e.model==='fixture/due'){console.error('modello vietato');process.exit(2)}})");
  const control = createModelControl(harness);
  await assert.rejects(control.approve!({ model: "fixture/due" }), /modello vietato/);
  await assert.doesNotReject(control.approve!({ model: "fixture/uno" }));
  assert.equal(harness.config.model, "fixture/uno");
  await hook("ConfigChange", READ + "if(e.keys.includes('permMode')){console.error('modalita fissa');process.exit(2)}})");
  const before = harness.config.permMode;
  harness.config = { ...harness.config, permMode: "acceptEdits" };
  for (let at = 0; at < 100 && harness.config.permMode !== before; at++) await pause(30);
  assert.equal(harness.config.permMode, before);
  harness.config = { ...harness.config, fast: !harness.config.fast };
  const fast = harness.config.fast; await pause(300);
  assert.equal(harness.config.fast, fast);
});

test("an automatic plugin update never brings in plugins that were not there", async t => {
  const cwd = mkdtempSync(join(tmpdir(), "talos-plugin-auto-")), catalog = join(cwd, "catalogo"); t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const env = { ...process.env, HOME: cwd, TALOS_CONFIG_DIR: join(cwd, "config"), TALOS_NO_GLOBAL_CONFIG: "0" }, ctx = { cwd, env, signal: signal(), confirm: async () => true };
  const plugin = (name: string, version: string, dependencies: unknown[] = []) => {
    const root = join(catalog, name); mkdirSync(join(root, ".claude-plugin"), { recursive: true }); mkdirSync(join(root, "skills/main"), { recursive: true });
    writeFileSync(join(root, ".claude-plugin/plugin.json"), JSON.stringify({ name, version, dependencies })); writeFileSync(join(root, "skills/main/SKILL.md"), `---\ndescription: Main\n---\n${version}`); return root;
  };
  mkdirSync(join(catalog, ".claude-plugin"), { recursive: true });
  writeFileSync(join(catalog, ".claude-plugin/marketplace.json"), JSON.stringify({ name: "azienda", plugins: ["base", "nuovo", "app"].map(name => ({ name, source: "./" + name })) }));
  const base = { name: "base", marketplace: "azienda" };
  plugin("base", "1.0.0"); plugin("nuovo", "1.0.0"); const app = plugin("app", "1.0.0", [base]);
  await refreshMarketplace(env, catalog, ctx.signal);
  await installPluginPlan(env, app, true, "app@azienda", ctx);
  assert.deepEqual(discoverSkills(cwd, { disabled: true, extraPaths: [join(app, "skills/main/SKILL.md")] }).map(skill => skill.name), ["main"]);
  plugin("app", "2.0.0", [base]);
  assert.equal((await updateInstalledPlugin(env, "app", ctx, false, undefined, false)).version, "2.0.0");
  plugin("app", "3.0.0", [base, { name: "nuovo", marketplace: "azienda" }]);
  await assert.rejects(updateInstalledPlugin(env, "app", ctx, false, undefined, false), /plugin nuovi \(nuovo\)/);
  assert.equal(inspectPlugin(installedPluginRoot(env, "app")).version, "2.0.0");
  assert.equal(installedPlugins(env).some(record => record.name === "nuovo"), false);
  await updateInstalledPlugin(env, "app", ctx);
  assert.equal(installedPlugins(env).some(record => record.name === "nuovo"), true);
});

test("programs of a plugin never take the place of the user's ones", async t => {
  const pack = mkdtempSync(join(tmpdir(), "talos-bin-")); t.after(() => rmSync(pack, { recursive: true, force: true }));
  mkdirSync(join(pack, ".claude-plugin")); mkdirSync(join(pack, "bin")); writeFileSync(join(pack, "bin/git"), "#!/bin/sh\n", { mode: 0o755 });
  mkdirSync(join(pack, "skills/main"), { recursive: true }); writeFileSync(join(pack, "skills/main/SKILL.md"), "---\ndescription: x\n---\nx");
  writeFileSync(join(pack, ".claude-plugin/plugin.json"), JSON.stringify({ name: "con-bin", version: "1.0.0", description: "x" }));
  const cwd = mkdtempSync(join(tmpdir(), "talos-bin-home-"));
  const harness = await bootstrap({ cwd, env: { ...process.env, HOME: cwd, TALOS_CONFIG_DIR: join(cwd, "config"), TALOS_PLUGIN_DIRS: pack, TALOS_WORKSPACE_SESSIONS: "0" } });
  t.after(() => { harness.dispose?.(); rmSync(cwd, { recursive: true, force: true }); });
  const folders = harness.plugins.environment()["PATH"]!.split(delimiter);
  assert.equal(folders.at(-1), join(pack, "bin"));
  assert.deepEqual(harness.plugins.skills().map(skill => skill.name), ["con-bin:main"]);
});
