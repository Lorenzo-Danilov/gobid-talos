import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {bootstrap} from '../dist/core/bootstrap.js';
import {runTurn} from '../dist/core/agent.js';
import {captureModelRequest} from '../dist/core/session-model-context.js';
import {modelForkMessages} from '../dist/core/model-fork-context.js';
import {claudePrompt} from '../dist/providers/anthropic.js';
const root=mkdtempSync(join(tmpdir(),'native-model-fork-')),life=new AbortController();let h;
try{
 h=await bootstrap({cwd:root,env:{...process.env,HOME:root,TALOS_CONFIG_DIR:join(root,'config'),TALOS_NO_GLOBAL_CONFIG:'1',TALOS_MODELS_DEV:'0',
  TALOS_WORKSPACE_SESSIONS:'0',TALOS_COMPUTER_USE:'0',TALOS_CTX_LEARN:'0',TALOS_AUTO_TITLE:'0'}});
 let source,aux,turns=0;const errors=[];
 h.tools.middleware.register('prompt.section',(event,next)=>next({...event,text:String(event.text)+'\nCOMPOSED_CAPTURE'}),{plugin:'fixture',signal:life.signal});
 h.providers.register({id:'fixture',models:['model'],complete:async request=>{
  if(request.toolChoice==='none'){aux=request;return{text:'Fork answer',stopReason:'end',toolCalls:[]};}
  if(++turns===1){source=request;return{text:'',stopReason:'tool_use',toolCalls:[{type:'tool_call',id:'fork',name:'model_complete',input:{fork:true,prompt:'Read-only follow-up'}}]};}
  return{text:'Done',stopReason:'end',toolCalls:[]};
 }});
 h.setModel('fixture/model');await runTurn(h.deps(async()=>true),'Inspect without changing files',event=>{if(event.type==='error')errors.push(event.message);},life.signal);
 assert.deepEqual(errors,[]);assert.ok(aux);assert.ok(source);
 assert.deepEqual(aux.forkPrefix,captureModelRequest(source));assert.deepEqual(aux.tools,source.tools);
 assert.deepEqual(aux.messages.slice(0,source.messages.length),modelForkMessages(source.messages));
 assert.ok(aux.system.includes('COMPOSED_CAPTURE'));assert.equal(h.session.history().filter(message=>message.role==='user').length,1);
 assert.equal('signal' in aux.forkPrefix,false);assert.equal('onDelta' in aux.forkPrefix,false);
 const main=claudePrompt({...source,model:'claude-fable-5-2'});
 const fork=claudePrompt({...aux,model:'claude-fable-5-2',forkPrefix:{...aux.forkPrefix,model:'claude-fable-5-2'}});
 assert.deepEqual(fork.system,main.system);assert.deepEqual(fork.messages.slice(0,main.messages.length),main.messages);
 console.log('Native admitted request fork, mod composition, schema retention, read-only mode and Anthropic prefix: OK (fixture provider)');
}finally{life.abort();h?.dispose();rmSync(root,{recursive:true,force:true});}
