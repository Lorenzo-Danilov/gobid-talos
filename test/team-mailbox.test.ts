import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {Session} from '../src/core/session.js';
import {TeamMailbox} from '../src/core/team-mailbox.js';
import {registerTeam,forgetTeam} from '../src/gobidgroup/team-session.js';
import {resolveKingdomBus} from '../src/gobidgroup/kingdom-channel.js';
import {teamSayTool} from '../src/tools/team-tools.js';
import {runtimeEvents} from '../src/core/runtime-events.js';
import {runTurn} from '../src/core/agent.js';
import {buildConfig} from '../src/core/config.js';
import {createToolRegistry} from '../src/core/bootstrap.js';
import {resumeReplay} from '../src/tui/session-replay.js';
import type {AgentEvent,Provider,ModelTurn} from '../src/core/types.js';
import type {TuiTheme} from '../src/tui/branding.js';
const inbox=():ModelTurn=>({text:'',stopReason:'tool_use',toolCalls:[{type:'tool_call',id:crypto.randomUUID(),name:'team_inbox',input:{}}]});
const done=():ModelTurn=>({text:'Letto il messaggio del collaboratore.',stopReason:'end',toolCalls:[]});
function fixture(t:{after(fn:()=>void):void}){
 const root=mkdtempSync(join(tmpdir(),'talos-team-mail-')),env={TALOS_NO_GLOBAL_CONFIG:'1',TALOS_COMPACTION:'0',TALOS_CONFIG_DIR:join(root,'config'),TALOS_MAX_COMPLETION_REPAIRS:'0'};
 const config=buildConfig({cwd:root,env}),session=Session.create(config.sessionDir,'parent'),id='team-'+session.id;
 registerTeam({id,sessionId:session.id,sessionDir:config.sessionDir,members:[{slug:'worker',role:'worker',mandate:'Report status'}],work:Promise.resolve('Done'),at:Date.now()});
 const bus=resolveKingdomBus(env,config.sessionDir),tools=createToolRegistry({TALOS_TOOL_PROFILE:'standard'});
 t.after(()=>{forgetTeam(session.id,id);runtimeEvents.drain(session.id);rmSync(root,{recursive:true,force:true});});
 return{root,env,config,session,id,bus,tools};
}
test('a cancelled wake or new prompt preserves inbox mail; the model receives only a notice until team_inbox',async t=>{
 const f=fixture(t),events:AgentEvent[]=[];
 await teamSayTool.handler({to:'orchestratore',text:'REPORT_WORKER: stack healthy'}, {cwd:f.root,env:f.env,sessionDir:f.config.sessionDir,sessionId:'worker-session',signal:new AbortController().signal,confirm:async()=>true,kingdom:{id:f.id,self:'worker',peers:['orchestratore']}});
 assert.equal(runtimeEvents.has(f.session.id),true);assert.equal(f.bus.peekInbox(f.id,'orchestratore').length,1);
 runtimeEvents.drain(f.session.id);forgetTeam(f.session.id,f.id);let calls=0;
 const provider:Provider={id:'fake',models:[],complete:async request=>{
  const history=JSON.stringify(request.messages);
  if(++calls===1){assert.doesNotMatch(history,/REPORT_WORKER/);assert.match(history,/Hai un messaggio non letto in team_inbox/);assert.equal(f.bus.peekInbox(f.id,'orchestratore').length,1);return inbox();}
  assert.match(history,/REPORT_WORKER: stack healthy/);return done();
 }};
 await runTurn({config:f.config,session:f.session,tools:f.tools,provider,env:f.env,confirm:async()=>true},'Rispondi con lo stato ricevuto',event=>events.push(event),new AbortController().signal);
 assert.equal(f.bus.peekInbox(f.id,'orchestratore').length,0);assert.equal(events.filter(event=>event.type==='team_message').length,1);
 const theme=new Proxy({}, {get:()=> (text:string)=>text}) as TuiTheme;assert.doesNotMatch(resumeReplay(f.session,theme,100),/TALOS_TEAM_MESSAGE/);
});
test('interrupting after notification does not consume the report; the next turn can explicitly read it',async t=>{
 const f=fixture(t);f.bus.post(f.id,'worker','orchestratore','REPORT_BEFORE_INTERRUPT',Date.now());
 const controller=new AbortController();
 await assert.rejects(runTurn({config:f.config,session:f.session,tools:f.tools,env:f.env,confirm:async()=>true,provider:{id:'fake',models:[],complete:async request=>{
  assert.doesNotMatch(JSON.stringify(request.messages),/REPORT_BEFORE_INTERRUPT/);assert.match(JSON.stringify(request.messages),/team_inbox/);controller.abort();throw Error('cancelled generation');
 }}},'Rispondi sullo stato',()=>{},controller.signal));
 assert.equal(f.bus.peekInbox(f.id,'orchestratore').length,1);
 const loaded=Session.load(f.config.sessionDir,f.session.id),events:AgentEvent[]=[];let calls=0;
 await runTurn({config:f.config,session:loaded,tools:f.tools,env:f.env,confirm:async()=>true,provider:{id:'fake',models:[],complete:async request=>{
  if(++calls===1){assert.doesNotMatch(JSON.stringify(request.messages),/REPORT_BEFORE_INTERRUPT/);return inbox();}
  assert.match(JSON.stringify(request.messages),/REPORT_BEFORE_INTERRUPT/);return done();
 }}},'Nuova domanda: dimmi lo stato ricevuto',event=>events.push(event),new AbortController().signal);
 assert.equal(events.filter(event=>event.type==='team_message').length,0);assert.equal(loaded.history().filter(message=>message.content.some(part=>part.type==='tool_result'&&part.output.includes('REPORT_BEFORE_INTERRUPT'))).length,1);
});
test('notification receipts persist and deduplicate across resume without acknowledging inbox contents',async t=>{
 const f=fixture(t);f.bus.post(f.id,'worker','orchestratore','KEEP_UNTIL_READ',Date.now());
 const mailbox=new TeamMailbox(f.session,f.config.sessionDir,f.env),signal=new AbortController().signal;
 await assert.rejects(mailbox.notify(async()=>{throw Error('disk error');},()=>{},signal),/disk error/);assert.equal(f.bus.peekInbox(f.id,'orchestratore').length,1);
 await mailbox.notify(async message=>{f.session.append(message);},()=>{},signal);assert.equal(f.bus.peekInbox(f.id,'orchestratore').length,1);
 const loaded=Session.load(f.config.sessionDir,f.session.id);let appended=0;
 await new TeamMailbox(loaded,f.config.sessionDir,f.env).notify(async()=>{appended++;},()=>{},signal);
 assert.equal(appended,0);assert.equal(f.bus.peekInbox(f.id,'orchestratore')[0]?.text,'KEEP_UNTIL_READ');
});
test('cancelled notification and foreign sessions leave inbox messages intact',async t=>{
 const f=fixture(t);f.bus.post(f.id,'worker','orchestratore','OWNED_REPORT',Date.now());
 await assert.rejects(new TeamMailbox(f.session,f.config.sessionDir,f.env).notify(async message=>{f.session.append(message);},()=>{},AbortSignal.abort()));
 const other=Session.create(f.config.sessionDir,'other');let appended=0;
 assert.equal(await new TeamMailbox(other,f.config.sessionDir,f.env).notify(async()=>{appended++;},()=>{},new AbortController().signal),0);
 assert.equal(appended,0);assert.equal(f.bus.peekInbox(f.id,'orchestratore').length,1);
});
test('mail arriving during a tool is notified after its result, without injecting the report payload',async t=>{
 const f=fixture(t),events:AgentEvent[]=[];let calls=0;
 f.tools.register({name:'probe',description:'probe',schema:{type:'object'},handler:async()=>{f.bus.post(f.id,'worker','orchestratore','REPORT_DURING_TOOL',Date.now());return 'tool completed';}});
 const provider:Provider={id:'fake',models:[],complete:async request=>{
  if(++calls===1)return{text:'',stopReason:'tool_use',toolCalls:[{type:'tool_call',id:'probe-call',name:'probe',input:{}}]};
  const history=request.messages;
  if(calls===2){
   const result=history.findIndex(message=>message.content.some(part=>part.type==='tool_result'&&part.callId==='probe-call'));
   const notice=history.findIndex(message=>JSON.stringify(message).includes('Hai un messaggio non letto in team_inbox'));
   assert.ok(result>=0&&notice>result);assert.doesNotMatch(JSON.stringify(history),/REPORT_DURING_TOOL/);return inbox();
  }
  assert.match(JSON.stringify(history),/REPORT_DURING_TOOL/);return done();
 }};
 await runTurn({config:f.config,session:f.session,tools:f.tools,provider,env:f.env,confirm:async()=>true},'Controlla lo stato con probe',event=>events.push(event),new AbortController().signal);
 assert.ok(events.findIndex(event=>event.type==='team_message')>events.findIndex(event=>event.type==='tool_result'));
});

test('cold owner recovers every team and reads an older inbox explicitly',async t=>{
 const f=fixture(t);
 const {saveTeamHandoff}=await import('../src/gobidgroup/team-handoff.js');
 const {teamInboxTool}=await import('../src/tools/team-tools.js');
 saveTeamHandoff(f.config.sessionDir,{id:'older',sessionId:f.session.id,members:[],done:true,failed:false,report:''});
 saveTeamHandoff(f.config.sessionDir,{id:'newer',sessionId:f.session.id,members:[],done:true,failed:false,report:''});
 forgetTeam(f.session.id,f.id);
 f.bus.post('older','old-worker','orchestratore','OLD_REPORT',Date.now());
 f.bus.post('newer','new-worker','orchestratore','NEW_REPORT',Date.now());
 const mailbox=new TeamMailbox(f.session,f.config.sessionDir,f.env);
 assert.deepEqual(mailbox.pending().map(m=>m.teamId).sort(),['newer','older']);
 const ctx={cwd:f.root,env:f.env,sessionDir:f.config.sessionDir,sessionId:f.session.id,signal:new AbortController().signal,confirm:async()=>true};
 assert.match(String(await teamInboxTool.handler({team_id:'older'},ctx)),/OLD_REPORT/);
 assert.equal(f.bus.peekInbox('newer','orchestratore').length,1);
 assert.match(String(await teamInboxTool.handler({team_id:'foreign'},ctx)),/non appartenente/);
});

test('durable bus polling wakes the owner once without consuming the report',async t=>{
 const f=fixture(t);
 const {watchTeamMailbox}=await import('../src/core/team-mailbox-watch.js');
 const {PersistentKingdomChannel}=await import('../src/gobidgroup/kingdom-channel.js');
 const stop=watchTeamMailbox(()=>({session:f.session,directory:f.config.sessionDir,env:f.env}),10);t.after(stop);
 const events:unknown[]=[];const unsubscribe=runtimeEvents.subscribe(e=>{if(e.sessionId===f.session.id)events.push(e);});t.after(unsubscribe);
 new PersistentKingdomChannel(f.config.sessionDir).post(f.id,'worker','orchestratore','DURABLE_PAYLOAD',Date.now());
 await new Promise(resolve=>setTimeout(resolve,70));
 assert.equal(events.length,1);assert.doesNotMatch(JSON.stringify(events),/DURABLE_PAYLOAD/);
 assert.equal(f.bus.peekInbox(f.id,'orchestratore').length,1);
 runtimeEvents.drain(f.session.id);await new Promise(resolve=>setTimeout(resolve,30));assert.equal(events.length,1);
});
