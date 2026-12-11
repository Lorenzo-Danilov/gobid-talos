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
import { plainText } from "../src/tui/terminal-text.js";
const tick = () => new Promise(resolve => setTimeout(resolve, 5));

test("a mod moves focus and scroll in its own pane with $.ui.focus and $.ui.scroll", async t => {
  const root = mkdtempSync(join(tmpdir(), "mod-pane-focus-")); t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, ".claude-plugin")); mkdirSync(join(root, "hooks"));
  writeFileSync(join(root, ".claude-plugin/plugin.json"), '{"name":"lister"}');
  writeFileSync(join(root, "hooks/hooks.json"), '{"modules":["./register.mjs"]}');
  writeFileSync(join(root, "hooks/register.mjs"), `export function register(on){
on('session.start',async($,e,next)=>{await $.command.register({name:'list'});return next(e)});
on('command.run',{command:'list'},async($)=>{await $.ui.open({id:'list',title:'List'});return {}});
on('ui.render',{component:'Pane'},async($,e,next)=>{if(e.requestId!=='list')return next(e);const {Box,Text,Button}=$.ui.resolve(e);
const rows=Array.from({length:40},(_,i)=>Button({key:'row:'+i,label:'Row '+i}));
return Box({children:[Button({key:'jump',label:'Jump',onPress:async()=>{
 const focus=await $.ui.focus({requestId:'list',key:'row:30'});
 const missing=await $.ui.focus({requestId:'list',key:'nope'});
 const closed=await $.ui.scroll({in:'other',to:'end'});
 const end=await $.ui.scroll({in:'list',to:'end'});
 $.ui.status(JSON.stringify({focus,missing,closed,end}));}}),...rows,Text({children:'Bottom line'})]})});}
`);
  const host = new ExtensionHost(new ToolRegistry(), root), lifetime = new AbortController(); t.after(() => lifetime.abort());
  let pane: ExtensionPane | undefined; let status = "";
  host.bind({ mode: "tui", ui: { openPane: value => { pane = value; }, confirm: async () => false, input: async () => null,
    select: async () => null, notify: () => {}, setStatus(_id, text) { status = text; }, setWidget() {} } });
  await host.setBundle("lister", api => loadPluginMods(inspectPlugin(root), api, {}, root, () => ({ session_id: "session" }), lifetime.signal));
  await host.emit("session_start", { reason: "startup" });
  await host.commands.get("list")!.run("", host.publicApi()); assert.ok(pane);
  const screen = new ModPaneScreen(pane!, () => makeTheme(DEFAULT_UI, GOBIDGROUP_DARK), () => {});
  screen.render(80, 20); await tick(); screen.render(80, 20);
  screen.key("", { name: "return" });
  for (let i = 0; i < 20 && !status; i++) await tick();
  const result = JSON.parse(status);
  assert.deepEqual(result.focus, {});
  assert.match(result.missing.deny, /non disegnato/);
  assert.match(result.closed.deny, /non e' aperto/);
  assert.deepEqual(result.end, {});
  screen.render(80, 20); await tick();
  assert.match(plainText(screen.render(80, 20).join("\n")), /Bottom line/);
  lifetime.abort();
});

test("$.ui.render draws a plugin component inside a pane and an empty Box where no hook draws", async t => {
  const root = mkdtempSync(join(tmpdir(), "mod-pane-render-")); t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, ".claude-plugin")); mkdirSync(join(root, "hooks"));
  writeFileSync(join(root, ".claude-plugin/plugin.json"), '{"name":"cards"}');
  writeFileSync(join(root, "hooks/hooks.json"), '{"modules":["./register.mjs"]}');
  writeFileSync(join(root, "hooks/register.mjs"), `export function register(on){
on('session.start',async($,e,next)=>{await $.command.register({name:'cards'});return next(e)});
on('command.run',{command:'cards'},async($)=>{await $.ui.open({id:'deck',title:'Deck'});return {}});
on('ui.render',{component:'card'},async($,e)=>{const {Text}=$.ui.resolve(e);return Text({children:'Card '+e.props.title})});
on('ui.render',{component:'Pane'},async($,e,next)=>{if(e.requestId!=='deck')return next(e);const {Box}=$.ui.resolve(e);
const card=await $.ui.render({plugin:'cards',component:'card',props:{title:'Ace'}});
const none=await $.ui.render({plugin:'cards',component:'missing'});
return Box({children:[card,none]})});}
`);
  const host = new ExtensionHost(new ToolRegistry(), root), lifetime = new AbortController(); t.after(() => lifetime.abort());
  let pane: ExtensionPane | undefined;
  host.bind({ mode: "tui", ui: { openPane: value => { pane = value; }, confirm: async () => false, input: async () => null,
    select: async () => null, notify: () => {}, setStatus() {}, setWidget() {} } });
  await host.setBundle("cards", api => loadPluginMods(inspectPlugin(root), api, {}, root, () => ({ session_id: "session" }), lifetime.signal));
  await host.emit("session_start", { reason: "startup" });
  await host.commands.get("cards")!.run("", host.publicApi()); assert.ok(pane);
  const screen = new ModPaneScreen(pane!, () => makeTheme(DEFAULT_UI, GOBIDGROUP_DARK), () => {});
  screen.render(80, 20); await tick();
  assert.match(plainText(screen.render(80, 20).join("\n")), /Card Ace/);
  lifetime.abort();
});
