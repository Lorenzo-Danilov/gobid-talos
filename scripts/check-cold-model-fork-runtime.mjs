import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {bootstrap} from '../dist/core/bootstrap.js';
import {runTurn} from '../dist/core/agent.js';
import {sessionModelContext} from '../dist/core/session-model-context.js';
const resumed=process.argv[2]==='resume';
const root=resumed?process.argv[3]:mkdtempSync(join(tmpdir(),'node-cold-fork-'));
const life=new AbortController();let h;
const env={...process.env,HOME:root,TALOS_CONFIG_DIR:join(root,'config'),TALOS_NO_GLOBAL_CONFIG:'1',TALOS_MODELS_DEV:'0',
 TALOS_WORKSPACE_SESSIONS:'0',TALOS_COMPUTER_USE:'0',TALOS_CTX_LEARN:'0',TALOS_AUTO_TITLE:'0'};
try{
 h=await bootstrap({cwd:root,env,...(resumed?{sessionId:process.argv[4]}:{})});let observed;
 h.providers.register({id:'fixture',models:['model'],complete:async request=>{observed=request;return{text:resumed?'Resumed fork answer':'Original answer',toolCalls:[],stopReason:'end'};}});
 h.setModel('fixture/model');
 if(resumed){
  const expected=JSON.parse(readFileSync(join(root,'expected-request.json'),'utf8'));
  const context=h.host.currentContext().createToolContext(life.signal);
  assert.ok(context.modelContext.compiled,'The fresh Node process must restore the persisted snapshot');
  assert.deepEqual(context.modelContext.compiled.request,expected);
  const users=h.session.history().filter(message=>message.role==='user').length;
  const result=JSON.parse(String(await h.tools.get('model_complete').handler({fork:true,prompt:'Question after cold resume'},{...context,confirm:async()=>true})));
  assert.equal(result.isAnswered,true);assert.equal(observed.toolChoice,'none');assert.deepEqual(observed.forkPrefix,expected);
  assert.deepEqual(observed.tools,expected.tools);assert.equal(h.session.history().filter(message=>message.role==='user').length,users);
  assert.ok(observed.messages.some(message=>message.content.some(part=>part.type==='text'&&part.text==='Original answer')));
  console.log('Cold fork restored in a separate Node process: OK');
 }else{
  h.tools.middleware.register('prompt.section',(event,next)=>next({...event,text:String(event.text)+'\nPRIVATE_PERSISTED_COMPOSITION'}),{plugin:'fixture',signal:life.signal});
  await runTurn(h.deps(async()=>true),'Original user request',()=>{},life.signal);
  const context=sessionModelContext(h.session,h.config);assert.ok(context.compiled);assert.ok(context.system.includes('PRIVATE_PERSISTED_COMPOSITION'));
  writeFileSync(join(root,'expected-request.json'),JSON.stringify(context.compiled.request),{mode:0o600});
  const id=h.session.id,directory=h.session.directory;h.dispose();h=undefined;life.abort();
  const child=spawnSync(process.execPath,[fileURLToPath(import.meta.url),'resume',root,id],{encoding:'utf8',timeout:30000});
  assert.equal(child.status,0,child.stderr||child.stdout);assert.match(child.stdout,/Cold fork restored/);
  const transcript=readFileSync(join(directory,id+'.jsonl'),'utf8');
  assert.doesNotMatch(transcript,/PRIVATE_PERSISTED_COMPOSITION|Question after cold resume/);
  console.log('Native checkpoint persistence, separate-process resume, read-only fork and transcript isolation: OK');
 }
}finally{life.abort();h?.dispose();if(!resumed)rmSync(root,{recursive:true,force:true});}
