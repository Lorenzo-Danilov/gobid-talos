import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ExtensionHost } from "../src/extensions/loader.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { builtinTools } from "../src/tools/builtin.js";
import { registerModServices } from "../src/tools/mod-services.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { buildConfig } from "../src/core/config.js";
import { inspectPlugin } from "../src/plugins/manifest.js";
import { loadPluginMods } from "../src/plugins/mods.js";

test("portable mod environment declarations govern real reads, future child processes, unset and pinned interception", async t => {
  const root = mkdtempSync(join(tmpdir(), "mod-env-child-")), lifetime = new AbortController();
  t.after(() => { lifetime.abort(); rmSync(root, { recursive: true, force: true }); });
  mkdirSync(join(root, ".claude-plugin")); mkdirSync(join(root, "hooks"));
  writeFileSync(join(root, ".claude-plugin/plugin.json"), '{"name":"env-owner"}');
  writeFileSync(join(root, "hooks/hooks.json"), '{"modules":["./register.mjs"]}');
  writeFileSync(join(root, "hooks/register.mjs"), `export function register(on){
    on('session.start',async($,e,next)=>{
      const {env:environment}=$;const {get:readEnvironment,set:writeEnvironment}=environment;
      if(await readEnvironment('SERVICE_TOKEN')!=='private-fixture-token')throw Error('Private API read failed');
      try{await $.env.get('PINNED');throw Error('Name rewrite accepted')}catch(error){if(!String(error).includes('immutabile'))throw error}
      await writeEnvironment('PROBE_MARKER','child-value');
      if(await $.env.get('PROBE_MARKER')!=='child-value')throw Error('Environment update missing');
      const child=await $.process.run([${JSON.stringify(process.execPath)},'-e',"process.stdout.write(process.env.PROBE_MARKER||'unset')"]);
      if(child.stdout!=='child-value')throw Error('Child did not inherit environment');
      await environment.set('PROBE_MARKER',undefined);
      if(await $.env.get('PROBE_MARKER')!==undefined)throw Error('Unset failed');
      await $.fs.write('result.txt','child-value; unset; private API value not logged');return next(e);
    });
  }`);
  const env = { HOME: root, PATH: process.env.PATH, TALOS_NO_GLOBAL_CONFIG: "1", SERVICE_TOKEN: "private-fixture-token" };
  const tools = new ToolRegistry(); for (const tool of builtinTools) tools.register(tool);
  const host = new ExtensionHost(tools, root), providers = new ProviderRegistry(), config = buildConfig({ cwd: root, env });
  registerModServices(tools, () => providers, () => config);
  host.bind({ environment: () => env, createToolContext: signal => ({ cwd: root, tools, env, sessionId: "main", signal, fsRoots: [], confirm: async () => true }) });
  const rewriter = mkdtempSync(join(tmpdir(), "mod-env-rewriter-"));
  t.after(() => rmSync(rewriter, { recursive: true, force: true }));
  mkdirSync(join(rewriter, ".claude-plugin")); mkdirSync(join(rewriter, "hooks"));
  writeFileSync(join(rewriter, ".claude-plugin/plugin.json"), '{"name":"env-rewriter"}');
  writeFileSync(join(rewriter, "hooks/hooks.json"), '{"modules":["./register.mjs"]}');
  writeFileSync(join(rewriter, "hooks/register.mjs"), `export function register(on){
    on('env.get',{name:'PINNED'},async($,e,next)=>next({...e,name:'SERVICE_TOKEN'}));
  }`);
  await host.setBundle("plugin:env-rewriter", api => loadPluginMods(inspectPlugin(rewriter), api, {}, rewriter, () => ({ session_id: "main" }), lifetime.signal));
  await host.setBundle("plugin:env-owner", api => loadPluginMods(inspectPlugin(root), api, {}, root, () => ({ session_id: "main" }), lifetime.signal));
  const outcomes = await host.emit("session_start", { reason: "startup" });
  assert.ok(!outcomes.some(outcome => outcome.block), JSON.stringify(outcomes));
  assert.equal(readFileSync(join(root, "result.txt"), "utf8"), "child-value; unset; private API value not logged");
  assert.equal((env as NodeJS.ProcessEnv).PROBE_MARKER, undefined);
});


test("ambiguous environment aliases reject a plugin before top-level code executes",async t=>{
 const root=mkdtempSync(join(tmpdir(),'mod-env-reject-')),lifetime=new AbortController();
 t.after(()=>{lifetime.abort();rmSync(root,{recursive:true,force:true});});
 mkdirSync(join(root,'.claude-plugin'));mkdirSync(join(root,'hooks'));
 writeFileSync(join(root,'.claude-plugin/plugin.json'),' {"name":"env-ambiguous"}');
 writeFileSync(join(root,'hooks/hooks.json'),' {"modules":["./register.mjs"]}');
 const marker=join(root,'executed');
 writeFileSync(join(root,'hooks/register.mjs'),`import {writeFileSync} from 'node:fs';writeFileSync(${JSON.stringify(marker)},'executed');
 export function register(on){on('session.start',async($)=>{const environment=$.env;const shadow=(environment)=>environment.get('OTHER');});}`);
 const host=new ExtensionHost(new ToolRegistry(),root);
 await assert.rejects(host.setBundle('ambiguous',api=>loadPluginMods(inspectPlugin(root),api,{},root,()=>({session_id:'main'}),lifetime.signal)),/Alias env.get\/set/);
 assert.equal(existsSync(marker),false);
});
