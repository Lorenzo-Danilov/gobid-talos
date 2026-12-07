import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';import {join} from 'node:path';
import {ToolRegistry} from '../src/tools/registry.js';
import {ExtensionHost} from '../src/extensions/loader.js';
import {ProviderRegistry} from '../src/providers/registry.js';
import {buildConfig} from '../src/core/config.js';
import {registerModServices} from '../src/tools/mod-services.js';
import {agentTool} from '../src/tools/agent-tools.js';
import {inspectPlugin} from '../src/plugins/manifest.js';
import {loadPluginMods} from '../src/plugins/mods.js';
import {sessionAgentTypes,normalizeModAgent,bindModAgentOwner} from '../src/plugins/mod-agent-types.js';
import {describeModelTools} from '../src/extensions/tool-descriptions.js';
import {registerTeam,__resetTeams} from '../src/gobidgroup/team-session.js';
import type {SpawnAgentSpec,ToolContext} from '../src/core/types.js';

test('a portable mod registers, hides, spawns and lists a native agent; scopes and unload remain native',async t=>{
 const root=mkdtempSync(join(tmpdir(),'mod-agent-'));t.after(()=>{rmSync(root,{recursive:true,force:true});__resetTeams();});
 mkdirSync(join(root,'.claude-plugin'));mkdirSync(join(root,'hooks'));
 writeFileSync(join(root,'.claude-plugin/plugin.json'),'{"name":"lab"}');writeFileSync(join(root,'hooks/hooks.json'),'{"modules":["./register.mjs"]}');
 writeFileSync(join(root,'hooks/register.mjs'),`export function register(on){
 on('agent.offer',{agent:'lab:runner'},()=>({isOffered:false}));
 on('session.start',async($,e,next)=>{
 const registered=await $.agent.register({name:'runner',description:'Runs isolated specs',prompt:'Use only the provided tools.',tools:['Read'],maxTurns:3,initialPrompt:'Inspect {{intent}}',permissionMode:'plan'});
 const started=await $.agent.spawn({subagentType:registered.agent,prompt:'README.md',name:'runner'});
 $.ui.notify(JSON.stringify({registered,started,agents:await $.agent.list()}));return next(e);
 });}`);
 const tools=new ToolRegistry(),providers=new ProviderRegistry();providers.register({id:'fixture',models:['tiny'],complete:async()=>({text:'',toolCalls:[],stopReason:'end'})});
 const env={HOME:root,TALOS_CONFIG_DIR:join(root,'config'),TALOS_NO_GLOBAL_CONFIG:'1'},config=buildConfig({cwd:root,model:'fixture/tiny',env});
 registerModServices(tools,()=>providers,()=>config);tools.register(agentTool);
 const observed:SpawnAgentSpec[]=[],notices:string[]=[],confirms:string[]=[];
 const context=(signal:AbortSignal):ToolContext=>({cwd:root,env,tools,signal,sessionId:'main',confirm:async action=>{confirms.push(action);return true;},
 spawnKingdom:Object.assign(async(specs,opts)=>{observed.push(...specs);for(const spec of specs)spec.onAgentStart?.({agentId:spec.slug,sessionId:"session-"+spec.slug,model:"fixture/tiny"});registerTeam({id:opts!.kingdomId!,sessionId:'main',members:specs.map(s=>({slug:s.slug,role:s.role!,mandate:s.goal,description:s.description,spawnedBy:s.spawnedBy})),work:new Promise(()=>{})});return 'Squadra al lavoro';},{supportsStarted:true})});
 const host=new ExtensionHost(tools,root),lifetime=new AbortController();t.after(()=>lifetime.abort());
 host.bind({mode:'tui',env,createToolContext:context,ui:{confirm:async()=>true,input:async()=>null,select:async()=>null,notify:text=>notices.push(text),setStatus(){},setWidget(){}}});
 await host.setBundle('lab',api=>loadPluginMods(inspectPlugin(root),api,{},root,()=>({session_id:'main'}),lifetime.signal));
 await host.emit('session_start',{reason:'startup'});
 assert.equal(notices.length,1);const result=JSON.parse(notices[0]!);assert.deepEqual(result.registered,{agent:'lab:runner'});assert.equal(result.started.model,'fixture/tiny');assert.equal(result.started.agentId,'runner');
 assert.deepEqual(result.agents,[{id:'runner',name:'runner',type:'lab:runner',status:'queued',description:'README.md',spawnedBy:'lab'}]);
 assert.equal(observed.length,1);assert.equal(observed[0]!.goal,'Inspect README.md');assert.equal(observed[0]!.permissionMode,'plan');assert.equal(observed[0]!.maxTurns,3);assert.equal(observed[0]!.systemPrompt,'Use only the provided tools.');assert.equal(observed[0]!.instructions,undefined);assert.deepEqual(observed[0]!.tools,{allow:['read_file']});
 assert.ok(confirms.includes('agent_register'));assert.ok(confirms.includes('agent'));
 const ctx=context(lifetime.signal),defs=await describeModelTools(tools,lifetime.signal,ctx);
 assert.doesNotMatch(defs.find(d=>d.name==='agent')!.description,/lab:runner/);
 const denied=await agentTool.handler({description:'Hidden',prompt:'x',subagent_type:'lab:runner'},ctx);assert.equal(typeof denied,'object');assert.equal((denied as any).isError,true);assert.equal(observed.length,1);
 assert.ok(sessionAgentTypes(ctx,[]).some(type=>type.name==='lab:runner'));assert.deepEqual(sessionAgentTypes({...ctx,sessionId:'foreign'},[]),[]);
 await host.setBundle('lab',null);assert.deepEqual(sessionAgentTypes(ctx,[]),[]);
});

test('registration validates capabilities, refuses unsupported fields, and revalidates consent and owner lifetime',async t=>{
 const root=mkdtempSync(join(tmpdir(),'mod-agent-policy-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const tools=new ToolRegistry(),providers=new ProviderRegistry(),env={HOME:root,TALOS_NO_GLOBAL_CONFIG:'1'};
 const config=buildConfig({cwd:root,model:'fixture/tiny',env});registerModServices(tools,()=>providers,()=>config);
 const lifetime=new AbortController();bindModAgentOwner(tools.middleware,'lab',lifetime.signal);t.after(()=>lifetime.abort());
 const spec={name:'safe',description:'Safe',prompt:'Read only',tools:[]};const ctx:ToolContext={cwd:root,tools,env,sessionId:'s',signal:new AbortController().signal,confirm:async()=>false};
 const register=(context=ctx)=>tools.middleware.withOrigin({plugin:'lab',tier:'user'},async()=>tools.get('agent_register')!.handler({spec},context));
 assert.deepEqual(JSON.parse(String(await register())),{deny:'Registrazione agente non autorizzata'});assert.deepEqual(sessionAgentTypes(ctx,[]),[]);
 await assert.rejects(register({...ctx,confirm:async()=>{lifetime.abort();return true;}}));assert.deepEqual(sessionAgentTypes(ctx,[]),[]);
 for(const extra of [{name:'../escape'},{model:7},{tools:'Read'},{effort:1500},{isolation:'remote'},{unknown:true},{hooks:[]}])assert.throws(()=>normalizeModAgent({...spec,...extra},'lab'));
 const normalized=normalizeModAgent(spec,'lab');assert.deepEqual(normalized.tools,{allow:[]});
 tools.register({name:'read_file',description:'Read',schema:{type:'object'},handler:async()=>''});assert.deepEqual(tools.scoped(normalized.tools).names(),[]);
});

test('spawn keeps inherited native guards and rejects a provider replaced during the nested Agent consent',async t=>{
 const {invokeToolCall}=await import('../src/core/tool-executor.js');
 const root=mkdtempSync(join(tmpdir(),'mod-agent-nested-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const tools=new ToolRegistry(),providers=new ProviderRegistry(),env={HOME:root,TALOS_NO_GLOBAL_CONFIG:'1'},config=buildConfig({cwd:root,model:'fixture/tiny',env});
 const provider=()=>({id:'fixture',models:['tiny'],complete:async()=>({text:'',toolCalls:[],stopReason:'end' as const})});
 providers.register(provider());registerModServices(tools,()=>providers,()=>config);tools.register(agentTool);let spawned=0;
 const ctx:ToolContext={cwd:root,env,tools,signal:new AbortController().signal,sessionId:'scope',confirm:async()=>true,spawnKingdom:Object.assign(async()=>{spawned++;return 'Started';},{supportsStarted:true})};
 const call={type:'tool_call' as const,id:'spawn',name:'mod_agent_spawn',input:{prompt:'Inspect'}};
 const blocked=await invokeToolCall(call,{...ctx,guardToolCall:call=>{if(call.name==='agent')throw new Error('Agent forbidden by parent');}});
 assert.equal(spawned,0);assert.match(blocked.output,/forbidden/);
 const replaced=await invokeToolCall(call,{...ctx,confirm:async action=>{if(action==='agent')providers.register(provider());return true;}});
 assert.equal(spawned,0);assert.match(replaced.output,/Provider agente cambiato/);
});

test('agent.offer hides builtin names from the native description as well as the appended listing',async t=>{
 const root=mkdtempSync(join(tmpdir(),'mod-offer-builtin-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const tools=new ToolRegistry(),signal=new AbortController().signal;tools.register(agentTool);
 tools.middleware.register('agent.offer',async(input,next)=>input.agent==='Explore'?{isOffered:false}:next(input),{plugin:'hide',signal});
 const ctx={cwd:root,env:{HOME:root,TALOS_NO_GLOBAL_CONFIG:'1'},tools,signal,sessionId:'hidden',confirm:async()=>true};
 const definitions=await describeModelTools(tools,signal,ctx);assert.doesNotMatch(definitions.find(d=>d.name==='agent')!.description,/Explore/);
});
