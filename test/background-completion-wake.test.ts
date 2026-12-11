import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { runTurn } from "../src/core/agent.js";
import { backgroundManager } from "../src/core/background.js";
import { buildConfig } from "../src/core/config.js";
import { Session } from "../src/core/session.js";
import { WorkspaceSession } from "../src/core/workspace-sessions.js";
import type { Provider } from "../src/core/types.js";
import { ToolRegistry } from "../src/tools/registry.js";

test("con una casella l'esito di una shell staccata arriva da li', una volta sola", t => {
  const sessionId = `s-wake-${Date.now()}`;
  const delivered: string[] = [];
  backgroundManager.setCompletionChannel(sessionId, text => { delivered.push(text); return true; });
  t.after(() => backgroundManager.setCompletionChannel(sessionId, undefined));
  const task = backgroundManager.createTask("npm test", { sessionId });
  backgroundManager.markDetached(task.id, 0);
  backgroundManager.finishTask(task.id, "done", 0);
  assert.equal(delivered.length, 1);
  assert.match(delivered[0]!, /TALOS_BACKGROUND_EVENTS[\s\S]*npm test[\s\S]*"exitCode":0/);
  assert.deepEqual(backgroundManager.drainCompletions(sessionId), [], "niente seconda consegna al giro successivo");
});

test("senza casella, o se la consegna fallisce, l'esito resta per il prossimo giro come prima", t => {
  const sessionId = `s-nowake-${Date.now()}`;
  backgroundManager.setCompletionChannel(sessionId, () => false);
  t.after(() => backgroundManager.setCompletionChannel(sessionId, undefined));
  const task = backgroundManager.createTask("npm run build", { sessionId });
  backgroundManager.markDetached(task.id, 0);
  backgroundManager.finishTask(task.id, "failed", 2);
  assert.equal(backgroundManager.drainCompletions(sessionId)[0]?.exitCode, 2);
});

test("dopo un turno la sessione ferma riceve nella sua casella la fine di una shell staccata", async t => {
  const cwd = mkdtempSync(join(tmpdir(), "talos-bg-wake-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const env = { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_COMPACTION: "0", TALOS_SESSION_BUS_DIR: join(cwd, "bus") };
  const config = buildConfig({ cwd, env });
  const session = Session.create(config.sessionDir, "idle-wake");
  const channel = new WorkspaceSession({ cwd, env, sessionId: session.id });
  t.after(() => { channel.close(); backgroundManager.setCompletionChannel(session.id, undefined); });
  const provider: Provider = { id: "test", models: ["test"], complete: async () => ({ text: "Avviato.", stopReason: "end", toolCalls: [] }) };
  await runTurn({ config, session, tools: new ToolRegistry(), provider, env, workspaceSession: channel, confirm: async () => true },
    "avvia i test in background", () => {}, new AbortController().signal);
  const task = backgroundManager.createTask("npm test", { sessionId: session.id });
  backgroundManager.markDetached(task.id, 0);
  backgroundManager.finishTask(task.id, "done", 0);
  const pending = channel.pending();
  assert.equal(pending.length, 1, "la notifica e' nella casella: watchWorkspaceInbox sveglia la sessione");
  assert.equal(pending[0]?.fromLabel, "shell");
  assert.match(pending[0]!.text, /npm test/);
  assert.deepEqual(backgroundManager.drainCompletions(session.id), []);
});

test('ten running shells add no recurring prompt context; one completion is delivered once and wakes its owning inbox',async t=>{
 const cwd=mkdtempSync(join(tmpdir(),'quiet-shells-')),env={TALOS_NO_GLOBAL_CONFIG:'1',TALOS_COMPACTION:'0',TALOS_SESSION_BUS_DIR:join(cwd,'bus')};
 const config=buildConfig({cwd,env}),session=Session.create(config.sessionDir,'quiet-shells'),channel=new WorkspaceSession({cwd,env,sessionId:session.id});
 const tasks=Array.from({length:10},(_,i)=>{const task=backgroundManager.createTask('NO_INJECTION_TASK_'+i,{sessionId:session.id});backgroundManager.markDetached(task.id,0);backgroundManager.appendOutput(task.id,'PROGRESS_ONLY_'+i);return task;});
 t.after(()=>{channel.close();backgroundManager.setCompletionChannel(session.id,undefined);for(const task of tasks)backgroundManager.finishTask(task.id,'killed');backgroundManager.drainCompletions(session.id);rmSync(cwd,{recursive:true,force:true});});
 const requests:string[]=[],provider:Provider={id:'test',models:['test'],complete:async request=>{requests.push(JSON.stringify(request));return {text:'OK',toolCalls:[],stopReason:'end'};}};
 const deps={config,session,tools:new ToolRegistry(),provider,env,workspaceSession:channel,confirm:async()=>true};
 for(const prompt of ['First unrelated request','Second unrelated request'])await runTurn(deps,prompt,()=>{},new AbortController().signal);
 assert.equal(requests.length,2);for(const request of requests)assert.doesNotMatch(request,/NO_INJECTION_TASK_|PROGRESS_ONLY_|TALOS_BACKGROUND_EVENTS/);assert.deepEqual(channel.pending(),[]);
 backgroundManager.finishTask(tasks[0]!.id,'done',0);assert.equal(channel.pending().length,1);assert.deepEqual(backgroundManager.drainCompletions(session.id),[]);
 await runTurn(deps,'Read the completion',()=>{},new AbortController().signal);assert.match(requests[2]!,/NO_INJECTION_TASK_0/);assert.doesNotMatch(requests[2]!,/NO_INJECTION_TASK_[1-9]/);assert.equal(channel.pending().length,0);
 await runTurn(deps,'Another unrelated request',()=>{},new AbortController().signal);assert.equal((requests[3]!.match(/NO_INJECTION_TASK_0/g)??[]).length,1);
});

test('idle shell completion wakes an internal model turn with no synthetic user prompt or visible payload',async t=>{
 const {watchWorkspaceInbox}=await import('../src/core/workspace-sessions.js');
 const {resumeReplay}=await import('../src/tui/session-replay.js');
 const cwd=mkdtempSync(join(tmpdir(),'hidden-shell-wake-')),env={TALOS_NO_GLOBAL_CONFIG:'1',TALOS_COMPACTION:'0',TALOS_SESSION_BUS_DIR:join(cwd,'bus')};
 const config=buildConfig({cwd,env}),session=Session.create(config.sessionDir,'hidden-wake'),channel=new WorkspaceSession({cwd,env,sessionId:session.id});
 let busy=false,wakes=0;const requests:string[]=[],events:any[]=[];
 const provider:Provider={id:'test',models:['test'],complete:async request=>{requests.push(JSON.stringify(request));return {text:'Shell result received',toolCalls:[],stopReason:'end'};}};
 const deps={config,session,tools:new ToolRegistry(),provider,env,workspaceSession:channel,confirm:async()=>true},signal=new AbortController().signal;
 await runTurn(deps,'Original authorized task',event=>events.push(event),signal);
 let done!:(error?:unknown)=>void;const completed=new Promise<void>((resolve,reject)=>{done=error=>error?reject(error):resolve();});
 const watcher=watchWorkspaceInbox({channel:()=>channel,busy:()=>busy,intervalMs:10,maxWakes:0,
  wake:()=>{assert.fail('notification was submitted as a user prompt');},wakeNotification:()=>{
   busy=true;wakes++;void runTurn({...deps,runtimeEventOnly:true},'',event=>events.push(event),signal).then(()=>done(),done).finally(()=>{busy=false;});return true;
  }});
 t.after(()=>{watcher.dispose();channel.close();backgroundManager.setCompletionChannel(session.id,undefined);rmSync(cwd,{recursive:true,force:true});});
 const task=backgroundManager.createTask('OWNED_SHELL_COMPLETION',{sessionId:session.id});backgroundManager.markDetached(task.id,0);backgroundManager.finishTask(task.id,'done',0);
 let timer:ReturnType<typeof setTimeout>|undefined;try{await Promise.race([completed,new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new Error('Internal wake did not run')),3000);})]);}finally{clearTimeout(timer);}
 assert.equal(wakes,1);assert.equal(requests.length,2);assert.match(requests[1]!,/OWNED_SHELL_COMPLETION/);assert.match(requests[1]!,/SYSTEM_EVENT/);
 assert.equal(session.history().filter(message=>message.role==='user'&&!message.isMeta).length,1);
 const note=session.history().find(message=>message.visibility==='hidden'&&JSON.stringify(message).includes('OWNED_SHELL_COMPLETION'));assert.ok(note);assert.equal(note.origin?.kind,'system');
 const theme=new Proxy({},{get:()=> (text:string)=>text}) as any;
 const visible=resumeReplay(session,theme,180);assert.doesNotMatch(visible,/Il sub agent|TALOS_BACKGROUND_EVENTS|SYSTEM_EVENT|OWNED_SHELL_COMPLETION/);assert.match(visible,/Original authorized task/);
 assert.equal(events.filter(event=>event.type==='user_message').length,0);assert.equal(events.filter(event=>event.type==='workspace_message').length,1);assert.equal(events.find(event=>event.type==='workspace_message').message.kind,'agent');assert.deepEqual(channel.pending(),[]);
});

test('internal UI wake preserves the composer and never enters user prompt history',async()=>{
 const {BottomInput}=await import('../src/tui/bottom-input.js');const {RUNTIME_EVENT_WAKE}=await import('../src/core/runtime-events.js');const {stdout}=await import('node:process');
 const submitted:string[]=[];let humanStarts=0;
 const input=new BottomInput({promptText:()=>'> ',footerLines:()=>[],completion:()=>null,hint:()=>'',onSubmit:async line=>{submitted.push(line);},onTurnStart:()=>humanStarts++,onQuit:()=>{}});
 const probe=input as any;probe.active=true;probe.render=()=>{};probe.cols=()=>80;probe.rows=()=>24;probe.history=['Human request'];probe.buffer='Unsent draft';
 const write=stdout.write;stdout.write=(()=>true) as typeof stdout.write;
 try{
  assert.equal(input.wakeRuntime(),false);assert.equal(probe.buffer,'Unsent draft');probe.buffer='';assert.equal(input.wakeRuntime(),true);await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(submitted,[RUNTIME_EVENT_WAKE]);assert.deepEqual(probe.history,['Human request']);assert.equal(humanStarts,0);assert.equal(probe.buffer,'');
 }finally{input.requestQuit();stdout.write=write;}
});

test("una shell gia' attesa con bash_output non sveglia di nuovo la sessione", async t => {
  const sessionId = `s-awaited-${Date.now()}`;
  const delivered: string[] = [];
  backgroundManager.setCompletionChannel(sessionId, text => { delivered.push(text); return true; });
  t.after(() => backgroundManager.setCompletionChannel(sessionId, undefined));
  const task = backgroundManager.createTask("npm run typecheck", { sessionId });
  backgroundManager.markDetached(task.id, 0);
  const waiting = backgroundManager.waitForTask(task.id, new AbortController().signal);
  backgroundManager.finishTask(task.id, "done", 0);
  await waiting;
  assert.deepEqual(delivered, [], "chi aspettava ha gia' l'esito");
  assert.deepEqual(backgroundManager.drainCompletions(sessionId), []);
});

test("leggere l'esito prima del risveglio ritira la notifica dalla casella", async t => {
  const cwd = mkdtempSync(join(tmpdir(), "talos-bg-retract-"));
  const env = { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_SESSION_BUS_DIR: join(cwd, "bus") };
  const sessionId = `s-retract-${Date.now()}`;
  const channel = new WorkspaceSession({ cwd, env, sessionId });
  t.after(() => { channel.close(); backgroundManager.setCompletionChannel(sessionId, undefined); rmSync(cwd, { recursive: true, force: true }); });
  backgroundManager.setCompletionChannel(sessionId, report => { const message = channel.notify("shell", report); return message ? () => channel.acknowledge(message.id) : false; });
  const task = backgroundManager.createTask("npm test", { sessionId });
  backgroundManager.markDetached(task.id, 0);
  backgroundManager.finishTask(task.id, "done", 0);
  assert.equal(channel.pending().length, 1);
  backgroundManager.acknowledgeCompletion(task.id);
  assert.equal(channel.pending().length, 0, "letto con bash_output: niente turno in ritardo");
});
