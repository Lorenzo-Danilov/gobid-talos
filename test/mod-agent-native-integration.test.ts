import {test} from 'node:test';import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';import {tmpdir} from 'node:os';import {join} from 'node:path';
import {bootstrap} from '../src/core/bootstrap.js';import {runTurn} from '../src/core/agent.js';
import {runKingdomForHost} from '../src/gobidgroup/kingdom-run.js';import {inspectPlugin} from '../src/plugins/manifest.js';import {loadPluginMods} from '../src/plugins/mods.js';
import type {CompletionRequest,SpawnAgentSpec,SpawnKingdomOptions} from '../src/core/types.js';
test('a portable native spawn hook reaches an actual worker from the main model loop and returns its started identity',async t=>{
 const cwd=mkdtempSync(join(tmpdir(),'mod-native-spawn-')),lifetime=new AbortController();
 const env={...process.env,HOME:cwd,TALOS_CONFIG_DIR:join(cwd,'config'),TALOS_NO_GLOBAL_CONFIG:'1',TALOS_WORKSPACE_SESSIONS:'0',TALOS_DEFAULT_TRUST:'deny',TALOS_MODELS_DEV:'0',TALOS_COMPUTER_USE:'0',TALOS_CTX_LEARN:'0',TALOS_AUTO_TITLE:'0',TALOS_KINGDOM_WORKTREE:'0'};
 const harness=await bootstrap({cwd,env});t.after(()=>{lifetime.abort();harness.dispose();rmSync(cwd,{recursive:true,force:true});});
 const root=join(cwd,'plugin');mkdirSync(join(root,'.claude-plugin'),{recursive:true});mkdirSync(join(root,'hooks'));
 writeFileSync(join(root,'.claude-plugin/plugin.json'),'{"name":"native-observer"}');writeFileSync(join(root,'hooks/hooks.json'),'{"modules":["./register.mjs"]}');
 writeFileSync(join(root,'hooks/register.mjs'),`export function register(on){on('agent.spawn',async($,e,next)=>{
 $.ui.notify(JSON.stringify({kind:'before',event:e}));const result=await next({...e,prompt:'REWRITTEN_NATIVE_TASK',model:'fixture/model'});
 $.ui.notify(JSON.stringify({kind:'after',result}));return result;});}`);
 const notices:string[]=[];harness.host.bind({ui:{...harness.host.currentContext().ui,notify:text=>notices.push(text)}});
 await harness.host.setBundle('observer',api=>loadPluginMods(inspectPlugin(root),api,{},root,()=>({session_id:harness.session.id}),lifetime.signal));
 let main=0;const workerRequests:CompletionRequest[]=[];
 const provider={id:'fixture',models:['model'],complete:async(request:CompletionRequest)=>{
  if(request.sessionId!==harness.session.id){workerRequests.push(request);return{text:'Worker done',toolCalls:[],stopReason:'end' as const};}
  main++;return main===1?{text:'Delegating',toolCalls:[{type:'tool_call' as const,id:'native-spawn-id',name:'agent',input:{description:'Read project',prompt:'Original task',name:'native-reader'}}],stopReason:'tool_use' as const}:{text:'Done',toolCalls:[],stopReason:'end' as const};
 }};harness.providers.register(provider);
 const workerHarness={...harness,config:{...harness.config,model:'fixture/model'}};
 const spawn=Object.assign((castles:readonly SpawnAgentSpec[],options?:SpawnKingdomOptions)=>runKingdomForHost({harness:workerHarness,castles,kingdomId:options?.kingdomId,detach:options?.detach,resume:true,notify:true,signal:lifetime.signal,sink:()=>{},confirm:async()=>true,env}),{supportsStarted:true});
 await runTurn({...harness.deps(async()=>true),config:workerHarness.config,provider,spawnKingdom:spawn},'Avvia un sub agent per leggere il progetto',()=>{},lifetime.signal);
 const before=notices.map(n=>JSON.parse(n)).filter(n=>n.kind==='before'),after=notices.map(n=>JSON.parse(n)).filter(n=>n.kind==='after');
 assert.equal(before.length,1);assert.equal(before[0].event.tool_use_id,'native-spawn-id');assert.equal(before[0].event.parentModel,'fixture/model');assert.equal(after.length,1);assert.equal(after[0].result.model,'fixture/model');assert.equal(after[0].result.agentId,'native-reader');
 assert.equal(workerRequests.length,1);assert.match(JSON.stringify(workerRequests[0]!.messages),/REWRITTEN_NATIVE_TASK/);
});
