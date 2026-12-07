import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';import {tmpdir} from 'node:os';import {join} from 'node:path';
import {backgroundManager} from '../dist/core/background.js';import {runTurn} from '../dist/core/agent.js';
import {Session} from '../dist/core/session.js';import {WorkspaceSession,watchWorkspaceInbox} from '../dist/core/workspace-sessions.js';
import {buildConfig} from '../dist/core/config.js';import {ToolRegistry} from '../dist/tools/registry.js';
import {resumeReplay} from '../dist/tui/session-replay.js';
const cwd=mkdtempSync(join(tmpdir(),'quiet-wake-node-')),env={HOME:cwd,TALOS_NO_GLOBAL_CONFIG:'1',TALOS_AUTO_TITLE:'0',TALOS_COMPACTION:'0',TALOS_SESSION_BUS_DIR:join(cwd,'bus')};
const config=buildConfig({cwd,env}),session=Session.create(config.sessionDir,'node-wake'),channel=new WorkspaceSession({cwd,env,sessionId:session.id});
let watcher,timer;const requests=[];let busy=false;
try{
 const provider={id:'fixture',models:['tiny'],complete:async request=>{requests.push(JSON.stringify(request));return{text:'Completed',toolCalls:[],stopReason:'end'};}};
 const deps={config,session,provider,tools:new ToolRegistry(),env,workspaceSession:channel,confirm:async()=>true};
 await runTurn(deps,'Original request',()=>{},new AbortController().signal);
 let resolve,reject;const completed=new Promise((yes,no)=>{resolve=yes;reject=no;});
 watcher=watchWorkspaceInbox({channel:()=>channel,busy:()=>busy,intervalMs:10,wake:()=>{throw new Error('Synthetic user prompt');},wakeNotification:()=>{
  busy=true;void runTurn({...deps,runtimeEventOnly:true},'',()=>{},new AbortController().signal).then(resolve,reject).finally(()=>{busy=false;});return true;
 }});
 const task=backgroundManager.createTask('NODE_SHELL_COMPLETION',{sessionId:session.id});backgroundManager.markDetached(task.id,0);backgroundManager.finishTask(task.id,'done',0);
 timer=setTimeout(()=>reject(new Error('Wake timeout')),3000);await completed;
 assert.equal(requests.length,2);assert.match(requests[1],/NODE_SHELL_COMPLETION/);
 assert.equal(session.history().filter(message=>message.role==='user'&&!message.isMeta).length,1);
 assert.doesNotMatch(resumeReplay(session,new Proxy({},{get:()=>text=>text}),100),/NODE_SHELL_COMPLETION|SYSTEM_EVENT|Il sub agent/);
 assert.equal(channel.pending().length,0);console.log('Native completion wake: internal model turn, no synthetic user prompt or visible payload OK');
}finally{clearTimeout(timer);watcher?.dispose();channel.close();backgroundManager.setCompletionChannel(session.id,undefined);rmSync(cwd,{recursive:true,force:true});}
