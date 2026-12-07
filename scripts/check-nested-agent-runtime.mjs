import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {buildConfig} from '../dist/core/config.js';
import {Session} from '../dist/core/session.js';
import {ToolRegistry} from '../dist/tools/registry.js';
import {builtinTools} from '../dist/tools/builtin.js';
import {agentTool} from '../dist/tools/agent-tools.js';
import {ProviderRegistry} from '../dist/providers/registry.js';
import {runKingdomForHost} from '../dist/gobidgroup/kingdom-run.js';
import {kingdomLive} from '../dist/gobidgroup/kingdom-live.js';
const root=mkdtempSync(join(tmpdir(),'native-nested-')),controller=new AbortController();
let release;const childDone=new Promise(resolve=>release=resolve);let parents=0,children=0;const events=[],requests=[];
try{
 const env={HOME:root,TALOS_CONFIG_DIR:join(root,'config'),TALOS_NO_GLOBAL_CONFIG:'1',TALOS_KINGDOM_WORKTREE:'0'};
 const tools=new ToolRegistry();for(const tool of [...builtinTools,agentTool])tools.register(tool);
 const providers=new ProviderRegistry();providers.register({id:'fixture',models:['m'],complete:async request=>{
  requests.push(request);const first=request.messages.find(m=>m.role==='user')?.content.map(p=>p.type==='text'?p.text:'').join('')??'';
  if(first.includes('[COLLABORATORE parent]')){
   parents++;
   if(parents===1)return{text:'',stopReason:'tool_use',toolCalls:[{type:'tool_call',id:'delegate',name:'agent',input:{name:'reader',description:'Read',prompt:'CHILD_JOB',wait_for_start:true}}]};
   return{text:parents===2?'Waiting':'Parent final',toolCalls:[],stopReason:'end'};
  }
  children++;await childDone;return{text:'CHILD_RESULT',toolCalls:[],stopReason:'end'};
 }});
 const config=buildConfig({cwd:root,model:'fixture/m',env}),session=Session.create(config.sessionDir,'native-parent');
 const harness={env,config,session,tools,providers,fsRoots:[]};
 await runKingdomForHost({harness,castles:[{slug:'parent',goal:'Work'}],signal:controller.signal,sink:e=>events.push(e),confirm:async()=>true,env});
 assert.equal(parents,2);assert.equal(children,1);release();
 const until=Date.now()+4000;while(parents<3&&Date.now()<until)await new Promise(r=>setTimeout(r,5));
 assert.equal(parents,3);assert.ok(requests.some(request=>request.turnContext?.includes('CHILD_RESULT')));
 const parent=events.find(e=>e.type==='kingdom'&&e.phase==='session'&&e.slug==='parent'&&e.state==='spawned');
 const history=Session.load(config.sessionDir,parent.sessionId).history();assert.equal(history.filter(m=>m.role==='user'&&!m.isMeta).length,1);
 console.log('Native nested agents, readiness, background wake and hidden event delivery OK');
}finally{release?.();controller.abort();kingdomLive.clearAll();rmSync(root,{recursive:true,force:true});}
