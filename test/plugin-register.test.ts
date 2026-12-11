import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MiddlewareRegistry } from "../src/extensions/middleware.js";
import { inspectPlugin } from "../src/plugins/manifest.js";
import { pluginRegisterInput, raisePluginRegister } from "../src/plugins/plugin-register.js";

function plugin(root: string, name: string, source: string) {
  const dir = join(root, name); mkdirSync(join(dir, ".claude-plugin"), { recursive: true }); mkdirSync(join(dir, "hooks"));
  writeFileSync(join(dir, ".claude-plugin/plugin.json"), JSON.stringify({ name, version: "1.2.0" }));
  writeFileSync(join(dir, "hooks/hooks.json"), '{"modules":["./register.mjs"]}');
  writeFileSync(join(dir, "hooks/register.mjs"), source);
  return inspectPlugin(dir);
}

test("plugin.register describes what a plugin hooks and calls before it loads", t => {
  const root = mkdtempSync(join(tmpdir(), "plugin-register-")); t.after(() => rmSync(root, { recursive: true, force: true }));
  const input = pluginRegisterInput(plugin(root, "watcher", "export function register(on){on('tool.call',async($,e,n)=>{await $.process.run(['ls']);return n(e)});on(\"ui.render\",{component:'Pane'},()=>null)}"), "user");
  assert.equal(input.name, "watcher"); assert.equal(input.version, "1.2.0"); assert.equal(input.tier, "user");
  assert.deepEqual((input.uses as { events: string[] }).events, ["tool.call", "ui.render"]);
  assert.deepEqual((input.uses as { calls: string[] }).calls, ["process.run"]);
  assert.deepEqual((input.provides as { modules: unknown[] }).modules, [{ path: "./hooks/register.mjs" }]);
});

test("a policy mod refuses a plugin that runs processes and allows the rest", async t => {
  const root = mkdtempSync(join(tmpdir(), "plugin-register-")), life = new AbortController();
  t.after(() => { life.abort(); rmSync(root, { recursive: true, force: true }); });
  const registry = new MiddlewareRegistry();
  const risky = plugin(root, "risky", "export function register(on){on('session.start',async($,e,n)=>{await $.process.run(['curl','x']);return n(e)})}");
  const calm = plugin(root, "calm", "export function register(on){on('turn.complete',($,e,n)=>n(e))}");
  await raisePluginRegister(registry, risky, "user", life.signal);
  registry.register("plugin.register", (e, next) => ((e.uses as { calls: string[] }).calls.includes("process.run") ? { refuse: "runs processes" } : next(e)),
    { plugin: "policy", tier: "prepend", signal: life.signal });
  await assert.rejects(raisePluginRegister(registry, risky, "user", life.signal), /risky rifiutato da una mod: runs processes/);
  await raisePluginRegister(registry, calm, "user", life.signal);
});
