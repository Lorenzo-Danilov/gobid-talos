import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,mkdirSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {buildConfig} from '../src/core/config.js';
import {Session} from '../src/core/session.js';
import type {Harness} from '../src/core/bootstrap.js';
import type {AgentEvent,CompletionRequest,Provider} from '../src/core/types.js';
import {ProviderRegistry} from '../src/providers/registry.js';
import {ToolRegistry} from '../src/tools/registry.js';
import {builtinTools} from '../src/tools/builtin.js';
import {agentTool,listAgentsTool,agentStopTool,sendMessageTool} from '../src/tools/agent-tools.js';
import {runKingdomForHost} from '../src/gobidgroup/kingdom-run.js';
import {kingdomLive} from '../src/gobidgroup/kingdom-live.js';
import {teamsForSession,__resetTeams} from '../src/gobidgroup/team-session.js';
import {runtimeEvents} from '../src/core/runtime-events.js';
const deferred=<T>()=>{let resolve!:(value:T)=>void;const promise=new Promise<T>(r=>resolve=r);return{promise,resolve};};
const wait=async(check:()=>boolean)=>{const until=Date.now()+4000;while(!check()&&Date.now()<until)await new Promise(r=>setTimeout(r,5));assert.ok(check(),'condition did not become true');};
const text=(request:CompletionRequest)=>request.messages.find(m=>m.role==='user')?.content.filter(p=>p.type==='text').map(p=>p.text).join('\n')??'';
const done=(text:string)=>({text,toolCalls:[],stopReason:'end' as const});
function fixture(t:any,complete:Provider['complete'],envOverrides:NodeJS.ProcessEnv={}){
 const root=mkdtempSync(join(tmpdir(),'nested-agent-')),controller=new AbortController();
 const env={HOME:root,TALOS_CONFIG_DIR:join(root,'config'),TALOS_NO_GLOBAL_CONFIG:'1',TALOS_KINGDOM_WORKTREE:'0',...envOverrides};
 const tools=new ToolRegistry();for(const tool of [...builtinTools,agentTool,listAgentsTool,agentStopTool,sendMessageTool])tools.register(tool);
 const providers=new ProviderRegistry();providers.register({id:'fake',models:['m'],complete});
 const config=buildConfig({cwd:root,model:'fake/m',env});const session=Session.create(config.sessionDir,'main');
 const harness={config,env,session,tools,providers,fsRoots:[]} as unknown as Harness;
 t.after(()=>{controller.abort();kingdomLive.clearAll();runtimeEvents.discard('main',()=>true);__resetTeams();rmSync(root,{recursive:true,force:true});});
 const events:AgentEvent[]=[];
 const run=(extra:Record<string,unknown>={})=>runKingdomForHost({harness,castles:[{slug:'parent',goal:'PARENT_JOB',...extra}],signal:controller.signal,sink:e=>events.push(e),onWorkerEvent:(_slug,e)=>events.push(e),confirm:async()=>true,env});
 return{root,controller,harness,events,run};
}

test('a native worker delegates in background and wakes internally with the child result after its initial turn ends',async t=>{
 const child=deferred<void>();let parentCalls=0,childCalls=0;const requests:CompletionRequest[]=[];
 const f=fixture(t,async request=>{
  requests.push(request);
  if(text(request).includes('[COLLABORATORE parent]')){
   parentCalls++;
   if(parentCalls===1)return {text:'',stopReason:'tool_use',toolCalls:[{type:'tool_call',id:'child',name:'agent',input:{name:'reader',description:'Read child',prompt:'CHILD_JOB',wait_for_start:true}}]};
   return done(parentCalls===2?'PARENT_WAITING':'PARENT_FINAL');
  }
  childCalls++;await child.promise;return done('CHILD_RESULT');
 });
 const report=await f.run();assert.match(report,/PARENT_WAITING/);assert.equal(parentCalls,2);assert.equal(childCalls,1);
 const parent=f.events.find(e=>e.type==='kingdom'&&e.phase==='session'&&e.slug==='parent'&&e.state==='idle');assert.ok(parent&&parent.type==='kingdom'&&parent.phase==='session');
 const owned=teamsForSession(parent.sessionId);assert.equal(owned.length,1);assert.match(owned[0]!.members[0]!.slug,/^reader-[a-f0-9]{12}$/);
 assert.equal(teamsForSession('main').flatMap(team=>team.members).some(m=>m.slug===owned[0]!.members[0]!.slug),false);
 const listed=await listAgentsTool.handler({}, {sessionId:parent.sessionId,kingdom:{id:parent.kingdomId,self:'parent'}} as any);
 assert.match(String(listed),/reader-/);
 child.resolve();await wait(()=>parentCalls>=3&&!kingdomLive.reachable(parent.kingdomId,'parent'));
 const wake=requests.filter(r=>text(r).includes('[COLLABORATORE parent]')).at(-1)!;
 assert.match(JSON.stringify(wake),/CHILD_RESULT/);assert.match(JSON.stringify(wake),/RUNTIME_EVENTS/);
 const stored=Session.load(f.harness.config.sessionDir,parent.sessionId).history();
 assert.equal(stored.filter(m=>m.role==='user'&&!m.isMeta).length,1);
 assert.equal(f.events.some(e=>e.type==='user_message'&&/CHILD_RESULT|SYSTEM_EVENT/.test(e.text)),false);
});

test('nested depth is refused and a parent tool allowlist remains the child ceiling',async t=>{
 for(const limited of [true,false]){
  let calls=0,children=0;
  const f=fixture(t,async request=>{
   if(!text(request).includes('[COLLABORATORE parent]')){children++;return done('child');}
   calls++;return calls===1?{text:'',stopReason:'tool_use',toolCalls:[{type:'tool_call',id:'nested',name:'agent',input:{name:'child',description:'Child',prompt:'CHILD_JOB',wait_for_start:true}}]}:done('Parent done');
  },limited?{TALOS_KINGDOM_MAX_DEPTH:'1'}:{});
  await f.run(limited?{}:{tools:{allow:['read_file']}});assert.equal(children,0);
  const errors=f.events.filter(e=>e.type==='tool_result'&&e.result.isError);
  assert.ok(errors.length);assert.match(JSON.stringify(errors),limited?/Profondità massima/:/scope|sconosciuto|not found|non (?:registrato|disponibile|trovato)|Unknown/i);
 }
});

test('two parent workers give same-named children distinct live identities',async t=>{
 const calls=new Map<string,number>();
 const f=fixture(t,async request=>{
  const input=text(request),parent=input.includes('[COLLABORATORE parent]')?'parent':input.includes('[COLLABORATORE second]')?'second':undefined;
  if(!parent)return done('Child done');const n=(calls.get(parent)??0)+1;calls.set(parent,n);
  return n===1?{text:'',stopReason:'tool_use',toolCalls:[{type:'tool_call',id:'delegate-'+parent,name:'agent',input:{name:'reader',description:'Read',prompt:'CHILD_JOB',wait_for_start:true,background:false}}]}:done('Parent done');
 });
 await runKingdomForHost({harness:f.harness,castles:[{slug:'parent',goal:'Work'},{slug:'second',goal:'Work'}],signal:f.controller.signal,sink:e=>f.events.push(e),confirm:async()=>true,env:f.harness.env});
 const children=f.events.filter(e=>e.type==='kingdom'&&e.phase==='session'&&e.slug.startsWith('reader-')&&e.state==='spawned');
 assert.equal(children.length,2);assert.notEqual((children[0] as any).slug,(children[1] as any).slug);
});

test('the cumulative descendant budget rejects further launches before a second worker starts',async t=>{
 let parents=0,children=0;
 const f=fixture(t,async request=>{
  if(!text(request).includes('[COLLABORATORE parent]')){children++;return done('Child');}
  parents++;return parents<=2?{text:'',stopReason:'tool_use',toolCalls:[{type:'tool_call',id:'child-'+parents,name:'agent',input:{name:'child'+parents,description:'Work',prompt:'CHILD_JOB',background:false,wait_for_start:true}}]}:done('Finished');
 },{TALOS_AGENT_MAX_DESCENDANTS:'1'});
 await f.run();assert.equal(children,1);
 assert.ok(f.events.some(e=>e.type==='tool_result'&&e.result.isError&&e.result.output.includes('Budget di delega esaurito')));
});

test('a child cannot regain write tools excluded from its parent scope',async t=>{
 let parents=0,children=0;
 const f=fixture(t,async request=>{
  if(text(request).includes('[COLLABORATORE parent]')){
   parents++;return parents===1?{text:'',stopReason:'tool_use',toolCalls:[{type:'tool_call',id:'spawn',name:'agent',input:{description:'Read child',prompt:'CHILD_JOB',background:false,wait_for_start:true}}]}:done('Done');
  }
  children++;return children===1?{text:'',stopReason:'tool_use',toolCalls:[{type:'tool_call',id:'forbidden',name:'write_file',input:{path:'forbidden.txt',content:'wrong'}}]}:done('Read done');
 });
 await f.run({tools:{allow:['agent','read_file']}});
 const {existsSync}=await import('node:fs');assert.equal(existsSync(join(f.root,'forbidden.txt')),false);
 assert.ok(f.events.some(e=>e.type==='kingdom'&&e.phase==='tool'&&e.tool==='write_file'&&e.state==='error'));
});

test('stopping an idle parent cancels its running descendants without an automatic wake',async t=>{
 let parents=0,aborted=false;const entered=deferred<void>();
 const f=fixture(t,async request=>{
  if(text(request).includes('[COLLABORATORE parent]')){
   parents++;return parents===1?{text:'',stopReason:'tool_use',toolCalls:[{type:'tool_call',id:'spawn',name:'agent',input:{description:'Wait child',prompt:'CHILD_JOB',wait_for_start:true}}]}:done('Waiting');
  }
  entered.resolve();await new Promise<void>(resolve=>{if(request.signal.aborted){aborted=true;resolve();}else request.signal.addEventListener('abort',()=>{aborted=true;resolve();},{once:true});});return done('Stopped');
 });
 await f.run();await entered.promise;
 const parent=f.events.find(e=>e.type==='kingdom'&&e.phase==='session'&&e.slug==='parent'&&e.state==='idle');assert.ok(parent&&parent.type==='kingdom'&&parent.phase==='session');
 assert.equal(kingdomLive.stop(parent.kingdomId,'parent').ok,true);
 await wait(()=>aborted&&kingdomLive.activeWorkers().length===0);
 assert.equal(kingdomLive.reachable(parent.kingdomId,'parent'),false);assert.equal(runtimeEvents.has(parent.sessionId),false);assert.equal(parents,2);
});

test('a portable mod can spawn a nested agent from its worker hook context',async t=>{
 const {ExtensionHost}=await import('../src/extensions/loader.js');
 const {registerModServices}=await import('../src/tools/mod-services.js');
 const {inspectPlugin}=await import('../src/plugins/manifest.js');
 const {loadPluginMods}=await import('../src/plugins/mods.js');
 const {readFileSync}=await import('node:fs');
 let parents=0,children=0;
 const f=fixture(t,async request=>{
  if(!text(request).includes('[COLLABORATORE parent]')){children++;return done('API_CHILD_RESULT');}
  parents++;return parents===1?{text:'',stopReason:'tool_use',toolCalls:[{type:'tool_call',id:'trigger',name:'read_file',input:{path:'trigger.txt'}}]}:done('Parent done');
 });
 writeFileSync(join(f.root,'trigger.txt'),'read me');
 const root=join(f.root,'plugin');mkdirSync(join(root,'.claude-plugin'),{recursive:true});mkdirSync(join(root,'hooks'));
 writeFileSync(join(root,'.claude-plugin/plugin.json'),'{"name":"nested-mod"}');writeFileSync(join(root,'hooks/hooks.json'),'{"modules":["./register.mjs"]}');
 writeFileSync(join(root,'hooks/register.mjs'),`export function register(on){on('tool.call',{tool:'Read'},async($,e,next)=>{if(e.input.path==='trigger.txt'){
 const result=await $.agent.spawn({name:'api-reader',prompt:'API_CHILD_JOB'});$.store.set('result',result);$.store.set('agents',await $.agent.list());}return next(e);});}`);
 registerModServices(f.harness.tools,()=>f.harness.providers,()=>f.harness.config);
 const host=new ExtensionHost(f.harness.tools,f.root),harness={...f.harness,host} as Harness;
 host.bind({env:f.harness.env});t.after(()=>host.setBundle('nested-mod',null));
 await host.setBundle('nested-mod',api=>loadPluginMods(inspectPlugin(root),api,{},root,()=>({session_id:'main'}),f.controller.signal));
 await runKingdomForHost({harness,castles:[{slug:'parent',goal:'PARENT_JOB'}],signal:f.controller.signal,sink:e=>f.events.push(e),confirm:async()=>true,env:f.harness.env});
 const saved=JSON.parse(readFileSync(join(root,'mod-store.json'),'utf8'));
 assert.equal(children,1);assert.equal(saved.result.model,'fake/m');assert.match(saved.result.agentId,/^api-reader-/);assert.equal(saved.agents[0].parentId,'parent');
});

test('real grandchildren share the root budget and stop at the configured depth',async t=>{
 for(const budget of [undefined,'1']){
  const calls=new Map<string,number>(),sessions=new Set<string>();
  const f=fixture(t,async request=>{
   const id=request.sessionId!;sessions.add(id);const n=(calls.get(id)??0)+1;calls.set(id,n);
   const input=text(request),next=input.includes('LEVEL_3')?'LEVEL_4':input.includes('LEVEL_2')?'LEVEL_3':'LEVEL_2';
   return n===1?{text:'',stopReason:'tool_use',toolCalls:[{type:'tool_call',id:'delegate',name:'agent',input:{name:'level',description:'Nested work',prompt:next,wait_for_start:true,background:false}}]}:done('Done');
  },budget?{TALOS_AGENT_MAX_DESCENDANTS:budget}:{});
  await f.run();assert.equal(sessions.size,budget?2:3);
  assert.ok(f.events.some(e=>e.type==='kingdom'&&e.phase==='tool'&&e.state==='error'&&new RegExp(budget?'Budget di delega':'Profondità massima').test(e.output??'')));
 }
});

test('resuming a finished nested child preserves its original read-only tools',async t=>{
 const {existsSync}=await import('node:fs');
 let parents=0,children=0,owner='';
 const f=fixture(t,async request=>{
  if(text(request).includes('[COLLABORATORE parent]')){
   parents++;owner=request.sessionId!;
   if(parents===1)return {text:'',stopReason:'tool_use',toolCalls:[{type:'tool_call',id:'spawn',name:'agent',input:{name:'readonly',description:'Read only',prompt:'CHILD_JOB',subagent_type:'readonly',wait_for_start:true}}]};
   if(parents===2){
    const team=teamsForSession(owner)[0]!,child=team.members[0]!;
    await wait(()=>!kingdomLive.reachable(team.id,child.slug));
    return {text:'',stopReason:'tool_use',toolCalls:[{type:'tool_call',id:'resume',name:'send_message',input:{to:child.slug,message:'Try writing now'}}]};
   }
   return done('Parent done');
  }
  children++;return children===2?{text:'',stopReason:'tool_use',toolCalls:[{type:'tool_call',id:'write',name:'write_file',input:{path:'forbidden.txt',content:'forbidden'}}]}:done('Child done');
 });
 mkdirSync(join(f.root,'.talos','agents'),{recursive:true});writeFileSync(join(f.root,'.talos','agents','readonly.md'),'---\nname: readonly\ndescription: Read only\ntools: Read\n---\nRead only.');
 await runKingdomForHost({harness:f.harness,castles:[{slug:'parent',goal:'PARENT_JOB'}],retainSessions:true,signal:f.controller.signal,sink:e=>f.events.push(e),confirm:async()=>true,env:f.harness.env});
 await wait(()=>children>=3&&parents>=3);
 assert.equal(existsSync(join(f.root,'forbidden.txt')),false);
 assert.ok(f.events.some(e=>e.type==='kingdom'&&e.phase==='tool'&&e.tool==='write_file'&&e.state==='error'));
 const team=teamsForSession(owner)[0]!;assert.doesNotMatch(JSON.stringify(team.members),/"assignment"|Read only\./);
});

test('worker controls cover all owned teams and cannot target another session',async t=>{
 const {registerTeam}=await import('../src/gobidgroup/team-session.js');
 const {createUserInbox}=await import('../src/core/user-inbox.js');
 const f=fixture(t,async()=>done('unused')),inboxes=new Map<string,ReturnType<typeof createUserInbox>>(),stopped:string[]=[];
 for(const [id,owner] of [['one','owner'],['two','owner'],['foreign','other']]){
  registerTeam({id:id!,sessionId:owner!,members:[{slug:id!,role:'general-purpose',mandate:'Work',status:'running'}],work:new Promise(()=>{}),at:Date.now()});
  const inbox=createUserInbox();inboxes.set(id!,inbox);kingdomLive.register(id!,id!,inbox,Date.now(),{stop:()=>{stopped.push(id!);}});
 }
 const ctx={sessionId:'owner',signal:f.controller.signal,kingdom:{id:'root',self:'parent'}} as any;
 const list=JSON.parse(String(await listAgentsTool.handler({},ctx)));assert.deepEqual(list.agents.map((a:any)=>a.name),['one','two']);
 assert.match(String(await sendMessageTool.handler({to:'one',message:'Continue'},ctx)),/consegnato/);assert.equal(inboxes.get('one')!.pending,1);
 await agentStopTool.handler({name:'one'},ctx);assert.deepEqual(stopped,['one']);
 const denied=await sendMessageTool.handler({to:'foreign',message:'Do not send'},ctx) as any;assert.equal(denied.isError,true);
 const stop=await agentStopTool.handler({name:'foreign'},ctx) as any;assert.equal(stop.isError,true);assert.equal(inboxes.get('foreign')!.pending,0);
});
