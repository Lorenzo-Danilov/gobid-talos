import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ExtensionHost } from "../dist/extensions/loader.js";
import { ToolRegistry } from "../dist/tools/registry.js";
import { inspectPlugin } from "../dist/plugins/manifest.js";
import { loadPluginMods } from "../dist/plugins/mods.js";

const root = mkdtempSync(join(tmpdir(), "talos-native-mod-")), lifetime = new AbortController();
let pane;
try {
  mkdirSync(join(root, ".claude-plugin")); mkdirSync(join(root, "hooks"));
  writeFileSync(join(root, ".claude-plugin/plugin.json"), '{"name":"native-ts"}');
  writeFileSync(join(root, "hooks/hooks.json"), '{"modules":["./register.mts"]}');
  writeFileSync(join(root, "hooks/helper.ts"), "export enum Value { Ready = 7 }; export const label: string = 'Native value '+Value.Ready;");
  writeFileSync(join(root, "hooks/register.mts"), `import {label} from './helper.js';
    import {jsx,jsxs} from 'claude-code/jsx-runtime';
    export function register(on: any) {
      on('session.start', async ($: any,e: any,next: any)=>{await $.command.register({name:'native-pane',description:'Native TypeScript pane',immediate:true});return next(e)});
      on('command.run',{command:'native-pane'},async($:any)=>{await $.ui.open({id:'native'});return {}});
      on('ui.render',async($:any,e:any)=>{const {Box,Text}=$.ui.resolve(e);return jsxs(Box,{children:[jsx(Text,{children:label})]})});
    }
  `);
  const tools = new ToolRegistry(), host = new ExtensionHost(tools, root);
  host.bind({ mode: "tui", createToolContext: signal => ({ cwd: root, tools, sessionId: "native", signal, confirm: async () => true }),
    ui: { openPane: value => { pane = value; }, confirm: async () => true, input: async () => null, select: async () => null,
      notify: message => { throw new Error("Unexpected notice: " + message); }, setStatus() {}, setWidget() {} } });
  await host.setBundle("plugin:native-ts", api => loadPluginMods(inspectPlugin(root), api, {}, root, () => ({ session_id: "native" }), lifetime.signal));
  await host.emit("session_start", { reason: "startup" });
  assert.equal(host.commands.get("native-pane")?.immediate, true);
  assert.equal((await host.listCommands(lifetime.signal)).find(command => command.name === "native-pane")?.immediate, true);
  await host.commands.get("native-pane").run("", host.publicApi());
  assert.ok(pane);
  assert.match(JSON.stringify(await pane.render(80, 24)), /Native value 7/);
  lifetime.abort(); assert.equal(pane.signal.aborted, true); await assert.rejects(pane.render(80, 24));
  await host.setBundle("plugin:native-ts", null);
  assert.equal(host.commands.has("native-pane"), false);
  console.log("PASS: compiled Node host, MTS entry, transformed TS enum/helper, JSX runtime, immediate command, pane and unload");
} finally { lifetime.abort(); rmSync(root, { recursive: true, force: true }); }
