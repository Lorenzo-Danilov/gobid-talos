import {runtimeEvents} from "../src/core/runtime-events.js";
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ExtensionHost } from '../src/extensions/loader.js';
import { ToolRegistry } from '../src/tools/registry.js';
import { Session } from '../src/core/session.js';
import { buildConfig } from '../src/core/config.js';
import { hookToolContext } from '../src/hooks/tool-context.js';
import { workerExtensionFactory } from '../src/gobidgroup/worker-extension-context.js';
import { createWorkerCommandClient, type WorkerCommandClient } from '../src/gobidgroup/worker-command-client.js';
import { CommandQueue } from '../src/extensions/command-queue.js';
import { inspectPlugin } from '../src/plugins/manifest.js';
import { loadPluginMods } from '../src/plugins/mods.js';
import { ProviderRegistry } from '../src/providers/registry.js';
import { runKingdomForHost } from '../src/gobidgroup/kingdom-run.js';
import { kingdomLive } from '../src/gobidgroup/kingdom-live.js';
import type { Harness } from '../src/core/bootstrap.js';
import type { AgentEvent, ToolContext } from '../src/core/types.js';

function fixture(t: { after(fn: () => void): void }) {
  const root=mkdtempSync(join(tmpdir(),'worker-command-')), lifetime=new AbortController();
  t.after(()=>{lifetime.abort();rmSync(root,{recursive:true,force:true});});
  const workerDir=join(root,'worker');mkdirSync(workerDir);
  const env={...process.env,HOME:root,TALOS_CONFIG_DIR:join(root,'config'),TALOS_NO_GLOBAL_CONFIG:'1'};
  const config=buildConfig({cwd:workerDir,env,model:'fixture/model'}),tools=new ToolRegistry(),host=new ExtensionHost(tools,root);
  const parent=Session.create(join(root,'sessions')),worker=Session.create(join(root,'sessions'));
  parent.append({role:'user',content:[{type:'text',text:'PARENT_PRIVATE'}]});
  let client!:WorkerCommandClient,stopped=false,parentCalls=0,allowed=true;
  const factory=workerExtensionFactory({config:()=>config,roots:()=>[],env,session:worker,tools,host,signal:lifetime.signal,trusted:true,
    confirm:async()=>allowed,guard:()=>{},commit:async()=>{},commandClient:()=>client});
  host.bind({mode:'sdk',createToolContext:signal=>({cwd:root,signal,sessionId:parent.id,confirm:async()=>true}),
    commandRunner:{sessionId:()=>parent.id,available:()=>true,presentation:()=>({isFullscreen:false,columns:80}),execute:async()=>{parentCalls++;return{};}}});
  const runs:string[]=[];
  client=createWorkerCommandClient({host,hooks:host,session:worker,config:()=>config,env,skills:()=>[],prompts:()=>[],signal:lifetime.signal,
    stopped:()=>stopped,roots:()=>[],trusted:true,run:async(text,origin,_signal,_prepared,accepted)=>{
      assert.equal(hookToolContext.getStore()?.sessionId,worker.id);runs.push(text);
      worker.append({role:'user',origin,content:[{type:'text',text}]});accepted?.(text);
    }});
  const bus=tools.middleware,parentQueue=host.commandQueue;
  const tool=tools.get('command_run')!,prompt=tools.get('prompt_submit')!;
  return {root,host,worker,parent,client,lifetime,factory,runs,parentQueue,config,env,tools,
    state:()=>({parentCalls}),stop:()=>{stopped=true;},deny:()=>{allowed=false;},
    command:(command:string,args='')=>bus.withOrigin({plugin:'caller',tier:'user'},()=>tool.handler({command,args},factory(lifetime.signal))),
    prompt:(text:string)=>bus.withOrigin({plugin:'caller',tier:'user'},()=>prompt.handler({text},factory(lifetime.signal)))};
}

test('worker command and prompt admission share only the worker queue and conversation',async t=>{
  const f=fixture(t);
  await f.host.setBundle('local',api=>api.registerCommand({name:'note',description:'Worker note',mode:'local',run:async()=>{
    assert.equal(hookToolContext.getStore()?.sessionId,f.worker.id);return 'WORKER_OUTPUT';}}));
  const command=f.command('note'),prompt=f.prompt('WORKER_PROMPT');
  assert.equal(f.client.queue.pending,2);assert.equal(f.parentQueue.pending,0);assert.deepEqual(f.runs,[]);
  await f.client.drain(f.lifetime.signal);await command;
  assert.equal(JSON.parse(String(await prompt)).origin.name,'caller');
  assert.deepEqual(f.runs,['WORKER_PROMPT']);assert.match(JSON.stringify(f.worker.history()),/WORKER_OUTPUT/);
  assert.doesNotMatch(JSON.stringify(f.parent.history()),/WORKER_OUTPUT|WORKER_PROMPT/);
  assert.deepEqual(f.state(),{parentCalls:0});
});

test('worker queue rejects revoked consent, replaced definitions, stopped and closed owners',async t=>{
  const f=fixture(t),register=()=>f.host.setBundle('local',api=>api.registerCommand({name:'note',description:'Note',mode:'local',run:async()=>{throw Error('must not run');}}));
  await register();const changed=f.command('note'),rejected=assert.rejects(changed,/Definizione/);await register();await f.client.drain(f.lifetime.signal);await rejected;
  const denied=f.command('note'),denial=assert.rejects(denied,/autorizzato/);f.deny();await f.client.drain(f.lifetime.signal);await denial;
  f.stop();await assert.rejects(f.command('note'),/non attivo/);await assert.rejects(f.prompt('no'),/cambiata/);
  assert.equal(f.parentQueue.pending,0);assert.deepEqual(f.state(),{parentCalls:0});
  const queue=new CommandQueue(),pending=queue.enqueue(async()=>{throw Error('must not run');},f.lifetime.signal);
  const closed=assert.rejects(pending,/chiusa/);queue.close();await closed;
});

test('portable mod timers can queue another worker command without self-awaiting the active queue',async t=>{
  const f=fixture(t),plugin=join(f.root,'plugin');mkdirSync(join(plugin,'.claude-plugin'),{recursive:true});mkdirSync(join(plugin,'hooks'));
  writeFileSync(join(plugin,'.claude-plugin/plugin.json'),'{"name":"worker-scheduler"}');
  writeFileSync(join(plugin,'hooks/hooks.json'),'{"modules":["./register.mjs"]}');
  writeFileSync(join(plugin,'hooks/register.mjs'),`export function register(on){
    on('session.start',async($,e,next)=>{await $.command.register({name:'schedule'});await $.command.register({name:'note'});return next(e)});
    on('command.run',{command:'schedule'},async($)=>{
      $.clock.after(0,async()=>{const result=await $.command.run({command:'note'});await $.ui.notify(result.text)});return {text:'SCHEDULED'};
    });
    on('command.run',{command:'note'},async($)=>({text:'OWNED:'+await $.session.id(),context:['WORKER_CONTEXT']}));
  }`);
  let done!:()=>void;const finished=new Promise<void>(resolve=>{done=resolve;});
  f.host.bind({ui:{notify:text=>{if(text==='OWNED:'+f.worker.id)done();},confirm:async()=>true,input:async()=>null,select:async()=>null,setStatus(){},setWidget(){}}});
  await f.host.setBundle('mod',api=>loadPluginMods(inspectPlugin(plugin),api,{},f.root,()=>({session_id:f.parent.id}),f.lifetime.signal));
  await f.host.emit('session_start',{reason:'startup'});
  const first=f.command('schedule');await f.client.drain(f.lifetime.signal);await first;
  await new Promise(resolve=>setTimeout(resolve,20));assert.equal(f.client.queue.pending,1);
  await f.client.drain(f.lifetime.signal);await finished;
  assert.match(JSON.stringify(f.worker.history()),/WORKER_CONTEXT/);assert.doesNotMatch(JSON.stringify(f.parent.history()),/WORKER_CONTEXT|OWNED:/);
  assert.deepEqual(f.state(),{parentCalls:0});
});

test('worker local commands cannot await their own active queue, and closing cancels pending work',async t=>{
  const f=fixture(t);
  await f.host.setBundle('local',api=>api.registerCommand({name:'recursive',description:'Recursive',mode:'local',run:async()=>{
    await assert.rejects(f.command('recursive'),/propria coda attiva/);return 'Recursion refused';}}));
  const result=f.command('recursive');await f.client.drain(f.lifetime.signal);assert.match(String(await result),/Recursion refused/);
  const pending=f.command('recursive'),rejected=assert.rejects(pending,/chiusa/);f.client.close();await rejected;
  assert.equal(f.client.queue.pending,0);assert.equal(f.parentQueue.pending,0);
});

test('active queue refuses synchronous recursion but admits detached work in FIFO order',async()=>{
  const queue=new CommandQueue(),signal=new AbortController().signal,events:string[]=[];
  let nested!:Promise<unknown>;
  const first=queue.enqueue(async()=>{
    assert.equal(queue.ownsCurrent,true);
    await queue.detached(async()=>{assert.equal(queue.ownsCurrent,false);nested=queue.enqueue(async()=>{events.push('second');},signal);});
    events.push('first');
  },signal);
  await queue.drain(async task=>{await task(signal);return true;});await first;
  await queue.drain(async task=>{await task(signal);return true;});await nested;
  assert.deepEqual(events,['first','second']);assert.equal(queue.ownsCurrent,false);
});


for(const retain of [false,true]) test(`real subagent drains commands before completion and owns retained callbacks (retain=${retain})`,async t=>{
  const f=fixture(t),providers=new ProviderRegistry(),events:AgentEvent[]=[];
  let calls=0,pending:Promise<unknown>|undefined,owned:ToolContext|undefined;
  await f.host.setBundle('local',api=>api.registerCommand({name:'note',description:'Note',mode:'local',run:async()=>{
    assert.notEqual(hookToolContext.getStore()?.sessionId,f.parent.id);return 'SUBAGENT_QUEUED_OUTPUT';}}));
  f.tools.register({name:'schedule_worker',description:'Queue a worker command',schema:{type:'object',properties:{}},handler:async(_input,ctx)=>{
    owned=ctx.extensionContextFactory!(f.lifetime.signal);
    pending=f.tools.middleware.withOrigin({plugin:'fixture',tier:'user'},()=>f.tools.get('command_run')!.handler({command:'note'},owned!));
    void pending.catch(()=>{});return 'Scheduled';
  }});
  providers.register({id:'fixture',models:['model'],complete:async()=>++calls===1
    ?{text:'',stopReason:'tool_use',toolCalls:[{type:'tool_call',id:'schedule',name:'schedule_worker',input:{}}]}
    :{text:'Worker finished',stopReason:'end',toolCalls:[]}});
  const harness={config:f.config,env:f.env,tools:f.tools,providers,host:f.host,session:f.parent,skills:[],projectTrusted:true} as unknown as Harness;
  await runKingdomForHost({harness,retainSessions:retain,castles:[{slug:'owned',goal:'Schedule a note'}],signal:f.lifetime.signal,sink:event=>events.push(event),
    confirm:async()=>true,env:{TALOS_NO_GLOBAL_CONFIG:'1',TALOS_KINGDOM_WORKTREE:'0'}});
  assert.ok(pending);assert.match(String(await pending),/SUBAGENT_QUEUED_OUTPUT/);
  assert.notEqual(owned?.sessionId,f.parent.id);assert.match(JSON.stringify(owned!.sessionMessages!()),/SUBAGENT_QUEUED_OUTPUT/);
  assert.doesNotMatch(JSON.stringify(f.parent.history()),/SUBAGENT_QUEUED_OUTPUT/);
  assert.equal(f.host.commandQueue.pending,0);assert.equal(owned!.commandClient!.runner.ready!(),retain);
  if(retain){
    const opened=events.find(event=>event.type==='kingdom'&&event.phase==='session'&&event.state==='idle');
    assert.ok(opened?.type==='kingdom'&&opened.phase==='session');
    const next=f.tools.middleware.withOrigin({plugin:'fixture',tier:'user'},()=>f.tools.get('prompt_submit')!.handler({text:'RETAINED_WORKER_PROMPT'},owned!));
    assert.equal(JSON.parse(String(await next)).text,'RETAINED_WORKER_PROMPT');
    const deadline=Date.now()+3000;
    while(kingdomLive.has(opened.kingdomId,'owned')&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,5));
    assert.equal(calls,3);assert.doesNotMatch(JSON.stringify(f.parent.history()),/RETAINED_WORKER_PROMPT/);
    assert.match(JSON.stringify(owned!.sessionMessages!()),/RETAINED_WORKER_PROMPT/);
    kingdomLive.release(opened.kingdomId,'owned');
    await assert.rejects(f.tools.get('command_run')!.handler({command:'note'},owned!),/non attivo/);
  }
  assert.ok(events.some(event=>event.type==='kingdom'&&event.phase==='session'&&event.state==='despawned'));
});


test('deferred commands issued by a worker command hook remain in the worker queue',async t=>{
 const f=fixture(t),plugin=join(f.root,'deferred-plugin');mkdirSync(join(plugin,'.claude-plugin'),{recursive:true});mkdirSync(join(plugin,'hooks'));
 writeFileSync(join(plugin,'.claude-plugin/plugin.json'),' {"name":"worker-deferred"}');
 writeFileSync(join(plugin,'hooks/hooks.json'),' {"modules":["./register.mjs"]}');
 writeFileSync(join(plugin,'hooks/register.mjs'),`export function register(on){
 on('session.start',async($,e,next)=>{await $.command.register({name:'schedule'});await $.command.register({name:'note'});return next(e)});
 on('command.run',{command:'schedule'},async($)=>{const receipt=await $.command.run({command:'note',defer:true});if(!receipt.queued)throw Error('No receipt');return {text:'QUEUED'};});
 on('command.run',{command:'note'},async($)=>({text:'DEFERRED:'+await $.session.id(),context:['DEFERRED_WORKER_CONTEXT']}));}`);
 await f.host.setBundle('deferred',api=>loadPluginMods(inspectPlugin(plugin),api,{},f.root,()=>({session_id:f.parent.id}),f.lifetime.signal));
 await f.host.emit('session_start',{reason:'startup'});
 const result=f.command('schedule');await f.client.drain(f.lifetime.signal);assert.match(String(await result),/QUEUED/);
 assert.match(JSON.stringify(f.worker.history()),/DEFERRED_WORKER_CONTEXT/,JSON.stringify(runtimeEvents.drain(f.worker.id)));
 assert.doesNotMatch(JSON.stringify(f.parent.history()),/DEFERRED_WORKER_CONTEXT|DEFERRED:/);
 assert.equal(f.parentQueue.pending,0);assert.deepEqual(f.state(),{parentCalls:0});
});
