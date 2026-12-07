import {runtimeEvents} from "../src/core/runtime-events.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ExtensionHost } from "../src/extensions/loader.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { inspectPlugin } from "../src/plugins/manifest.js";
import { loadPluginMods } from "../src/plugins/mods.js";

test("a portable mod queues a local command from its timer, refuses awaited hook calls and retains plugin origin", async t => {
  const root = mkdtempSync(join(tmpdir(), "mod-command-queue-")), lifetime = new AbortController();
  t.after(() => { lifetime.abort(); rmSync(root, { recursive: true, force: true }); });
  mkdirSync(join(root, ".claude-plugin")); mkdirSync(join(root, "hooks"));
  writeFileSync(join(root, ".claude-plugin/plugin.json"), '{"name":"scheduler"}');
  writeFileSync(join(root, "hooks/hooks.json"), '{"modules":["./register.mjs"]}');
  writeFileSync(join(root, "hooks/register.mjs"), `export function register(on){
    on('session.start',async($,e,next)=>{
      try{await $.command.run({command:'demo'});throw Error('Hook call was accepted')}
      catch(error){if(!String(error).includes('hook attivo'))throw error;await $.ui.notify('rejected')}
      $.clock.after(0,async()=>{await $.ui.notify('queued');const result=await $.command.run({command:'demo',args:'value'});await $.ui.notify(result.text)});
      return next(e);
    });
    on('command.run',{command:'demo'},async($,e,next)=>{if(e.origin.name!=='scheduler')throw Error('Wrong origin');const result=await next(e);return {text:'wrapped:'+result.text}});
  }`);
  const tools = new ToolRegistry(), host = new ExtensionHost(tools, root), notices: string[] = [];
  let queued!: () => void, done!: () => void, executed = 0, allowed = 0;
  const ready = new Promise<void>(resolve => { queued = resolve; }), finished = new Promise<void>(resolve => { done = resolve; });
  host.bind({ mode: "tui", createToolContext: signal => ({ cwd: root, tools, sessionId: "main", signal, confirm: async () => { allowed++; return true; } }),
    commandRunner: { sessionId: () => "main", available: name => name === "demo", presentation: () => ({ isFullscreen: true, columns: 80 }),
      execute: async request => { executed++; return { text: request.args }; } },
    ui: { notify: text => { notices.push(text); if (text === "queued") queued(); if (text === "wrapped:value") done(); },
      confirm: async () => true, input: async () => null, select: async () => null, setStatus() {}, setWidget() {} } });
  const descriptor = inspectPlugin(root);
  await host.setBundle("plugin:scheduler", api => loadPluginMods(descriptor, api, {}, root, () => ({ session_id: "main" }), lifetime.signal));
  const outcomes = await host.emit("session_start", { reason: "startup" });
  assert.ok(!outcomes.some(outcome => outcome.block), JSON.stringify(outcomes));
  await ready;
  await new Promise<void>(resolve => setImmediate(resolve)); assert.equal(executed, 0);
  await host.commandQueue.drain(async task => { await task(lifetime.signal); return true; });
  await finished;
  assert.equal(executed, 1); assert.equal(allowed, 1); assert.deepEqual(notices, ["rejected", "queued", "wrapped:value"]);
});


test("a plugin hook can await deferred admission without waiting for its own idle boundary",async t=>{
 const root=mkdtempSync(join(tmpdir(),'mod-command-defer-')),lifetime=new AbortController();
 t.after(()=>{lifetime.abort();rmSync(root,{recursive:true,force:true});});
 mkdirSync(join(root,'.claude-plugin'));mkdirSync(join(root,'hooks'));
 writeFileSync(join(root,'.claude-plugin/plugin.json'),' {"name":"deferred-scheduler"}');
 writeFileSync(join(root,'hooks/hooks.json'),' {"modules":["./register.mjs"]}');
 writeFileSync(join(root,'hooks/register.mjs'),`export function register(on){on('session.start',async($,e,next)=>{const receipt=await $.command.run({command:'demo',defer:true});if(!receipt.queued)throw Error('Not queued');await $.ui.notify('accepted');return next(e);});}`);
 const tools=new ToolRegistry(),host=new ExtensionHost(tools,root),notices:string[]=[];let executed=0;
 host.bind({mode:'tui',createToolContext:signal=>({cwd:root,tools,sessionId:'deferred-mod',dependsOnTurn:true,signal,confirm:async()=>true}),
 commandRunner:{sessionId:()=> 'deferred-mod',available:()=>true,presentation:()=>({isFullscreen:true,columns:80}),execute:async request=>{assert.equal(request.origin.name,'deferred-scheduler');executed++;return {text:'finished'};}},
 ui:{notify:text=>{notices.push(text);},confirm:async()=>true,input:async()=>null,select:async()=>null,setStatus(){},setWidget(){}}});
 await host.setBundle('scheduler',api=>loadPluginMods(inspectPlugin(root),api,{},root,()=>({session_id:'deferred-mod'}),lifetime.signal));
 const outcomes=await host.emit('session_start',{reason:'startup'});assert.ok(!outcomes.some(value=>value.block),JSON.stringify(outcomes));
 assert.deepEqual(notices,['accepted']);assert.equal(executed,0);assert.equal(host.commandQueue.pending,1);
 await host.commandQueue.drain(async task=>{await task(lifetime.signal);return true;});assert.equal(executed,1,JSON.stringify(runtimeEvents.drain('deferred-mod')));
});
