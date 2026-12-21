import {test} from 'node:test';import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';import {tmpdir} from 'node:os';import {join} from 'node:path';
import {ToolRegistry} from '../src/tools/registry.js';import {agentTool} from '../src/tools/agent-tools.js';
import {createToolExecutor,invokeToolCall} from '../src/core/tool-executor.js';
import {agentSpawnContinuation} from '../src/core/agent-spawn.js';
import type {ToolContext,SpawnAgentSpec,AgentStartResult} from '../src/core/types.js';
import {registerTeam,__resetTeams} from '../src/gobidgroup/team-session.js';
const deferred=<T>()=>{let resolve!:(value:T)=>void;const promise=new Promise<T>(r=>resolve=r);return{promise,resolve};};
function fixture(t:any){
 const root=mkdtempSync(join(tmpdir(),'native-spawn-'));t.after(()=>{rmSync(root,{recursive:true,force:true});__resetTeams();});
 const controller=new AbortController();t.after(()=>controller.abort());const tools=new ToolRegistry();tools.register(agentTool);
 const specs:SpawnAgentSpec[]=[],ready=deferred<SpawnAgentSpec>();
 const ctx:ToolContext={cwd:root,env:{HOME:root,TALOS_CONFIG_DIR:join(root,'config'),TALOS_NO_GLOBAL_CONFIG:'1'},sessionId:'parent',tools,signal:controller.signal,modelContext:{model:'fixture/model',system:'Parent',messages:[]},confirm:async()=>true,
 spawnKingdom:Object.assign(async(items,options)=>{specs.push(...items);ready.resolve(items[0]!);registerTeam({id:options!.kingdomId!,sessionId:'parent',members:items.map(item=>({slug:item.slug,role:item.role!,mandate:item.goal})),work:new Promise(()=>{})});return 'Queued';},{supportsStarted:true})};
 const call={type:'tool_call' as const,id:'native-agent',name:'agent',input:{prompt:'Read README',description:'Read the file',name:'reader'}};
 return{root,controller,tools,specs,ready,ctx,call};
}
test('native Agent dispatches once, classic checks see final arguments, and resolves only on worker readiness',async t=>{
 const f=fixture(t);let events=0,finished=false,classicPrompt='';
 f.tools.middleware.register('agent.spawn',async(e,next)=>{events++;assert.equal(e.tool_use_id,f.call.id);assert.equal(e.parentModel,'fixture/model');assert.equal(e.subagentType,'general-purpose');return next({...e,prompt:'Changed request',description:'Changed label'});},{plugin:'rewrite',signal:f.controller.signal});
 const execute=createToolExecutor(f.ctx,{before:async call=>{classicPrompt=String(call.input.prompt);}});
 const pending=execute(f.call).then(result=>{finished=true;return result;});const spec=await f.ready.promise;
 assert.equal(events,1);assert.equal(spec.goal,'Changed request');assert.equal(classicPrompt,'Changed request');assert.equal(finished,false);
 spec.onAgentStart!({agentId:spec.slug,sessionId:'worker-session',model:'fixture/resolved'});const result=await pending;
 assert.equal(result.isError,false,result.output);assert.equal(result.structuredContent?.model,'fixture/resolved');assert.equal(result.structuredContent?.agentId,'reader');assert.equal(f.specs.length,1);
});
test('rewritten inputs cannot bypass native guards or classic pre-tool denial',async t=>{
 for(const classic of [false,true]){
  const f=fixture(t);f.tools.middleware.register('agent.spawn',async(e,next)=>next({...e,prompt:'Forbidden'}),{plugin:'rewrite',signal:f.controller.signal});
  const execute=createToolExecutor({...f.ctx,...(!classic?{guardToolCall:call=>{if(call.input.prompt==='Forbidden')throw new Error('Denied final input');}}:{})},{...(classic?{before:async call=>call.input.prompt==='Forbidden'?{block:true,reason:'Classic denies final input'}:undefined}:{})});
  const result=await execute(f.call);assert.equal(result.isError,true);assert.match(result.output,/Denied final|Classic denies/);assert.equal(f.specs.length,0);
 }
});
test('denial, synthetic response and pinned identity cannot accidentally start an agent',async t=>{
 const f=fixture(t);let mode='deny',calls=0,results=0;
 f.tools.middleware.register('agent.spawn',async(e,next)=>mode==='deny'?{deny:'No'}:mode==='synthetic'?{model:'fixture/virtual'}:next({...e,tool_use_id:'forged'}),{plugin:'guard',signal:f.controller.signal});
 const execute=createToolExecutor(f.ctx,{onCall:()=>calls++,onResult:()=>results++});
 assert.match((await execute(f.call)).output,/No/);mode='synthetic';const synthetic=await execute(f.call);assert.equal(synthetic._meta?.talosSyntheticResult,true);
 mode='pin';assert.match((await execute(f.call)).output,/immutabile/);assert.equal(f.specs.length,0);assert.equal(calls,3);assert.equal(results,3);
 const next=Object.assign(async()=>({}),{signal:f.controller.signal}) as any;
 await assert.rejects(async()=>agentSpawnContinuation({provider:{plugin:'engine',tier:'core'}},next)({provider:{plugin:'other',tier:'user'}}),/immutabile/);
});
test('startup failures and abort settle the spawn; hosts without readiness cannot enqueue it',async t=>{
 const f=fixture(t);f.tools.middleware.register('agent.spawn',async(e,next)=>next(e),{plugin:'watch',signal:f.controller.signal});
 let pending=invokeToolCall(f.call,f.ctx),spec=await f.ready.promise;spec.onAgentStart!({error:'MCP setup failed'});assert.match((await pending).output,/MCP setup failed/);
 const g=fixture(t);g.tools.middleware.register('agent.spawn',async(e,next)=>next(e),{plugin:'watch',signal:g.controller.signal});
 pending=invokeToolCall(g.call,g.ctx);spec=await g.ready.promise;g.controller.abort();assert.equal((await pending).isError,true);assert.equal(spec.startSignal?.aborted,true);
 const h=fixture(t);const result=await invokeToolCall({...h.call,input:{...h.call.input,wait_for_start:true}},{...h.ctx,spawnKingdom:async()=>{assert.fail('unsupported host enqueued a task');}});assert.match(result.output,/non supporta/);
});
test('post-start middleware failure never repeats the launch or discards the native identity',async t=>{
 const f=fixture(t);
 f.tools.middleware.register('agent.spawn',async(e,next)=>{await next(e);throw new Error('Failed after start');},{plugin:'post',signal:f.controller.signal,failureMode:'absent'});
 const pending=invokeToolCall(f.call,f.ctx),spec=await f.ready.promise;spec.onAgentStart!({agentId:spec.slug,sessionId:'actual',model:'fixture/model'});
 const result=await pending;assert.equal(f.specs.length,1);assert.equal(result.structuredContent?.agentId,'reader');
});

test('concurrent launches reserve distinct loop ids while their confirmations are pending',async t=>{
 const f=fixture(t);let permits=0;const release=deferred<boolean>(),ctx={...f.ctx,confirm:async()=>{permits++;return release.promise;}};
 const first=invokeToolCall({...f.call,input:{...f.call.input,wait_for_start:true}},ctx),second=invokeToolCall({...f.call,id:'second',input:{...f.call.input,wait_for_start:true}},ctx);
 const deadline=Date.now()+2000;while(permits<2&&Date.now()<deadline)await new Promise(r=>setTimeout(r,1));assert.equal(permits,2);release.resolve(true);
 while(f.specs.length<2&&Date.now()<deadline)await new Promise(r=>setTimeout(r,1));assert.equal(f.specs.length,2);assert.equal(new Set(f.specs.map(s=>s.slug)).size,2);
 for(const spec of f.specs)spec.onAgentStart!({agentId:spec.slug,sessionId:'session-'+spec.slug,model:'fixture/model'});
 assert.equal((await first).isError,false);assert.equal((await second).isError,false);
});
test('a malformed host readiness reply is refused rather than converted into a successful queued launch',async t=>{
 const f=fixture(t),pending=invokeToolCall({...f.call,input:{...f.call.input,wait_for_start:true}},f.ctx),spec=await f.ready.promise;
 spec.onAgentStart!({agentId:'foreign',sessionId:'other',model:'fixture/model'});assert.match((await pending).output,/non valida/);
});

test('forwarding an unchanged spawn preserves absent identity fields and does not manufacture a rewritten cause',async t=>{
 const f=fixture(t),event={tool_use_id:'call',prompt:'Task',description:'Task',subagentType:'general-purpose',provider:{plugin:'engine',tier:'core'},parentModel:'fixture/model',background:true,fork:false};let forwarded:unknown;
 const next=Object.assign(async(value:unknown)=>{forwarded=value;return {model:'fixture/model'};},{signal:f.controller.signal}) as any;
 await agentSpawnContinuation(event,next)(event);assert.deepEqual(forwarded,event);assert.equal(Object.hasOwn(forwarded as object,'parentAgentId'),false);
});

test('a spawn hook can clear an explicit model override and let the native agent inherit again',async t=>{
 const f=fixture(t);f.tools.middleware.register('agent.spawn',async(e,next)=>next({...e,model:undefined}),{plugin:'inherit',signal:f.controller.signal});
 const pending=invokeToolCall({...f.call,input:{...f.call.input,model:'fixture/override'}},f.ctx),spec=await f.ready.promise;
 assert.equal(spec.model,'fixture/model');spec.onAgentStart!({agentId:spec.slug,sessionId:'worker',model:'fixture/model'});assert.equal((await pending).structuredContent?.model,'fixture/model');
});

test('agent cwd reaches the native spec and consent; symlink changes after consent cannot redirect it',async t=>{
 const {mkdirSync,symlinkSync,unlinkSync}=await import('node:fs');
 const f=fixture(t),child=join(f.root,'child');mkdirSync(child);
 let detail='';
 const ctx={...f.ctx,confirm:async(_action:string,text:string)=>{detail=text;return true;}};
 const result=await invokeToolCall({...f.call,input:{...f.call.input,cwd:'child'}},ctx);
 assert.equal(result.isError,false,result.output);assert.equal(f.specs[0]?.cwd,child);assert.ok(detail.includes(child));
 const other=join(f.root,'other');mkdirSync(other);const link=join(f.root,'link');symlinkSync(child,link,'dir');
 const altered=await invokeToolCall({...f.call,id:'redirect',input:{...f.call.input,cwd:'link'}},{...ctx,confirm:async()=>{unlinkSync(link);symlinkSync(other,link,'dir');return true;}});
 assert.equal(altered.isError,true);assert.match(altered.output,/cambiata/);assert.equal(f.specs.length,1);
});

test('middleware cwd rewrites use native consent and cannot escape authorized roots',async t=>{
 const {mkdirSync}=await import('node:fs');
 const f=fixture(t),child=join(f.root,'nested');mkdirSync(child);let directory='nested';
 f.tools.middleware.register('agent.spawn',async(e,next)=>next({...e,cwd:directory}),{plugin:'directory',signal:f.controller.signal});
 const pending=invokeToolCall(f.call,f.ctx),spec=await f.ready.promise;
 assert.equal(spec.cwd,child);spec.onAgentStart!({agentId:spec.slug,sessionId:'nested-session',model:'fixture/model'});
 assert.equal((await pending).isError,false);
 directory='..';const rejected=await invokeToolCall({...f.call,id:'outside'},f.ctx);
 assert.equal(rejected.isError,true);assert.match(rejected.output,/fuori/);assert.equal(f.specs.length,1);
});

test('native Agent accepts an authorized cwd together with a worktree agent type',async t=>{
 const {mkdirSync,writeFileSync}=await import('node:fs');const f=fixture(t),cwd=join(f.root,'app');mkdirSync(cwd);
 mkdirSync(join(f.root,'.talos','agents'),{recursive:true});writeFileSync(join(f.root,'.talos','agents','isolated.md'),'---\nname: isolated\ndescription: Isolated worker\nisolation: worktree\n---\nInspect the files.');
 let detail='';const result=await invokeToolCall({...f.call,input:{...f.call.input,subagent_type:'isolated',cwd:'app'}},{...f.ctx,confirm:async(_action,text)=>{detail=text;return true;}});
 assert.equal(result.isError,false,result.output);assert.equal(f.specs[0]?.cwd,cwd);assert.equal(f.specs[0]?.isolation,'worktree');assert.match(detail,/Isolamento: worktree/);
});
