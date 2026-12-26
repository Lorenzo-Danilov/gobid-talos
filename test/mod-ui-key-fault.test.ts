import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ExtensionHost } from "../src/extensions/loader.js";
import type { ExtensionPane } from "../src/extensions/types.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { inspectPlugin } from "../src/plugins/manifest.js";
import { loadPluginMods } from "../src/plugins/mods.js";
import { ModPaneScreen } from "../src/tui/mod-pane-screen.js";
import { makeTheme } from "../src/tui/branding.js";
import { DEFAULT_UI } from "../src/core/config.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";
const tick = () => new Promise(resolve => setTimeout(resolve, 5));

test("ui.key sees keys typed into a mod pane and ui.fault reports a render that throws", async t => {
  const root = mkdtempSync(join(tmpdir(), "mod-ui-key-")); t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, ".claude-plugin")); mkdirSync(join(root, "hooks"));
  writeFileSync(join(root, ".claude-plugin/plugin.json"), '{"name":"keys"}');
  writeFileSync(join(root, "hooks/hooks.json"), '{"modules":["./register.mjs"]}');
  writeFileSync(join(root, "hooks/register.mjs"), `const seen=[];let broken=false;
export function register(on){
on('session.start',async($,e,next)=>{await $.command.register({name:'show-keys',description:'Keys'});return next(e)});
on('command.run',{command:'show-keys'},async($)=>{await $.ui.open({id:'keys',title:'Keys'});return {}});
on('ui.key',($,e,next)=>{seen.push(e.key+(e.ctrl?'+ctrl':'')+':'+e.component+':'+e.plugin);broken=e.key==='x';$.ui.invalidate('ui.render');return next(e)});
on('ui.fault',($,e,next)=>{seen.push('fault:'+e.phase+':'+e.module+':'+e.reason);broken=false;$.ui.invalidate('ui.render');return next(e)});
on('ui.render',{component:'Pane'},async($,e,next)=>{if(e.requestId!=='keys')return next(e);if(broken)throw new Error('boom');const {Text}=$.ui.resolve(e);return Text({children:seen.join('|')||'empty'})});}
`);
  const host = new ExtensionHost(new ToolRegistry(), root), lifetime = new AbortController(); t.after(() => lifetime.abort());
  let pane: ExtensionPane | undefined;
  host.bind({ mode: "tui", ui: { openPane: value => { pane = value; }, confirm: async () => false, input: async () => null,
    select: async () => null, notify: () => {}, setStatus() {}, setWidget() {} } });
  await host.setBundle("keys", api => loadPluginMods(inspectPlugin(root), api, {}, root, () => ({ session_id: "session" }), lifetime.signal));
  await host.emit("session_start", { reason: "startup" });
  await host.commands.get("show-keys")!.run("", host.publicApi()); assert.ok(pane);
  const screen = new ModPaneScreen(pane!, () => makeTheme(DEFAULT_UI, GOBIDGROUP_DARK), () => {});
  screen.render(60, 10); await tick();
  screen.key("a", {}); screen.key("", { name: "l", ctrl: true }); await tick();
  screen.render(60, 10); await tick();
  assert.match(screen.render(60, 10).join("\n"), /a:Pane:keys\|l\+ctrl:Pane:keys/);
  screen.key("x", {}); await tick();
  for (let round = 0; round < 6; round++) { screen.render(60, 10); await tick(); }
  assert.match(screen.render(60, 10).join("\n").replace(/\s+/g, ""), /fault:render:keys:boom/);
  screen.dispose();
});
