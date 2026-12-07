import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';import {tmpdir} from 'node:os';import {join} from 'node:path';
import {ToolRegistry} from '../dist/tools/registry.js';
import {ProviderRegistry} from '../dist/providers/registry.js';
import {registerModServices} from '../dist/tools/mod-services.js';
import {agentTool} from '../dist/tools/agent-tools.js';
import {buildConfig} from '../dist/core/config.js';
import {bindModAgentOwner,sessionAgentTypes} from '../dist/plugins/mod-agent-types.js';
import {registerTeam,__resetTeams} from '../dist/gobidgroup/team-session.js';
import {invokeToolCall} from '../dist/core/tool-executor.js';
const root=mkdtempSync(join(tmpdir(),'mod-agent-node-')),lifetime=new AbortController();
try{
 const env={HOME:root,TALOS_CONFIG_DIR:join(root,'config'),TALOS_NO_GLOBAL_CONFIG:'1'},config=buildConfig({cwd:root,model:'fixture/tiny',env});
 const tools=new ToolRegistry(),providers=new ProviderRegistry();providers.register({id:'fixture',models:['tiny'],complete:async()=>({text:'',toolCalls:[],stopReason:'end'})});
 registerModServices(tools,()=>providers,()=>config);tools.register(agentTool);bindModAgentOwner(tools.middleware,'lab',lifetime.signal);
 let observed=0;tools.middleware.register('agent.spawn',async(e,next)=>{observed++;return next({...e,prompt:'Native observer task'});},{plugin:'observer',signal:lifetime.signal});
 const ctx={cwd:root,env,sessionId:'node-main',tools,signal:lifetime.signal,modelContext:{model:'fixture/tiny',system:'Fixture',messages:[]},confirm:async()=>true,
 spawnKingdom:Object.assign(async(specs,options)=>{for(const spec of specs)spec.onAgentStart?.({agentId:spec.slug,sessionId:"session-"+spec.slug,model:"fixture/tiny"});registerTeam({id:options.kingdomId,sessionId:'node-main',members:specs.map(s=>({slug:s.slug,role:s.role,mandate:s.goal,spawnedBy:s.spawnedBy})),work:new Promise(()=>{})});return 'Started';},{supportsStarted:true})};
 const run=(name,input)=>tools.middleware.withOrigin({plugin:'lab',tier:'user'},()=>invokeToolCall({type:'tool_call',name,input,id:name},ctx));
 const registered=await run('agent_register',{spec:{name:'runner',description:'Read files',prompt:'Read only',tools:['Read']}});assert.equal(registered.isError,false,registered.output);assert.equal(JSON.parse(registered.output).agent,'lab:runner');
 const spawned=await run('mod_agent_spawn',{subagentType:'lab:runner',prompt:'Read README'});assert.equal(spawned.isError,false,spawned.output);assert.equal(JSON.parse(spawned.output).model,'fixture/tiny');
 const listed=await run('mod_agent_list',{});assert.equal(JSON.parse(listed.output)[0].spawnedBy,'lab');assert.equal(observed,1);
 lifetime.abort();assert.deepEqual(sessionAgentTypes(ctx,[]),[]);
 console.log('Native mod agent registration, spawn, inventory and unload OK');
}finally{lifetime.abort();__resetTeams();rmSync(root,{recursive:true,force:true});}
