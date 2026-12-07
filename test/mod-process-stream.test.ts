import {test} from 'node:test';
import assert from 'node:assert/strict';
import {modProcessSpawn,takeProcessStream} from '../src/tools/mod-process-stream.js';
import {dispatchProcessStream,registerProcessStream} from '../src/plugins/mod-process-stream.js';
import {MiddlewareRegistry} from '../src/extensions/middleware.js';
import {backgroundManager} from '../src/core/background.js';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
function setup(t:{after(fn:()=>void):void}){
 const cwd=mkdtempSync(join(tmpdir(),'mod-stream-')),life=new AbortController(),sessionId='stream-'+cwd;
 t.after(()=>{life.abort();rmSync(cwd,{recursive:true,force:true});});
 const ctx={cwd,sessionId,signal:life.signal,confirm:async()=>true};
 const open=async(script:string)=>{const response=await modProcessSpawn.handler({argv:[process.execPath,'-e',script]},ctx);return takeProcessStream(JSON.parse(String(response)).ticket,sessionId);};
 return{ctx,open,life};
}
test('spawn streams both channels, preserves UTF8 and returns the child exit status',async t=>{
 const f=setup(t),stream=await f.open("process.stdout.write('first');setTimeout(()=>{process.stderr.write('水');process.stdout.write('last');process.exitCode=7},30)");
 const chunks=[];let exit;while(true){const step=await stream.next();if(step.done){exit=step.value;break;}chunks.push(step.value);}
 assert.equal(chunks.filter(c=>c.stream==='stdout').map(c=>c.text).join(''),'firstlast');
 assert.equal(chunks.filter(c=>c.stream==='stderr').map(c=>c.text).join(''),'水');assert.equal(exit?.code,7);
});
test('breaking a process stream or returning before the first pull kills its task',async t=>{
 const f=setup(t);for(const before of [false,true]){const stream=await f.open("console.log('ready');setInterval(()=>{},50)");
 if(!before)assert.equal((await stream.next()).done,false);
 await stream.return({code:null,signal:'SIGTERM'});assert.equal(backgroundManager.snapshots(f.ctx.sessionId).some(task=>task.status==='running'),false);}
});
test('spawn refuses consent and abort kills a child with no further output',async t=>{
 const f=setup(t);await assert.rejects(modProcessSpawn.handler({argv:[process.execPath,'-e','0']},{...f.ctx,confirm:async()=>false}),/autorizzato/);
 const stream=await f.open("console.log('ready');setInterval(()=>{},50)");await stream.next();f.life.abort();await assert.rejects(stream.next());
 await stream.return({code:null,signal:'SIGTERM'});assert.equal(backgroundManager.snapshots(f.ctx.sessionId).some(task=>task.status==='running'),false);
});
test('generator middleware rewrites chunks and closes the underlying stream',async t=>{
 const f=setup(t),registry=new MiddlewareRegistry();
 registerProcessStream(registry,{plugin:'redact',signal:f.life.signal,handler:async function*(e,next){
 const child=next(e);try{while(true){const row=await child.next();if(row.done)return row.value;yield {...row.value,text:row.value.text.replaceAll('private','***')};}}finally{await child.return({code:null,signal:'SIGTERM'});}
 }});
 const stream=dispatchProcessStream(registry,{},f.life.signal,(_e,signal)=>(async function*(){const raw=await f.open("console.log('private');setInterval(()=>{},50)");signal.addEventListener('abort',()=>{void raw.return({code:null,signal:'SIGTERM'});},{once:true});try{return yield* raw;}finally{await raw.return({code:null,signal:'SIGTERM'});}})());
 assert.match((await stream.next()).value!.text,/\*\*\*/);await stream.return({code:null,signal:'SIGTERM'});
 assert.equal(backgroundManager.snapshots(f.ctx.sessionId).some(task=>task.status==='running'),false);
});

test('a child terminated by a signal reports null code and its native signal',async t=>{
 const f=setup(t),stream=await f.open("process.kill(process.pid,'SIGTERM')");const result=await stream.next();assert.equal(result.done,true);assert.equal(result.value?.code,null);assert.equal(result.value?.signal,'SIGTERM');
});

test('spawn obeys existing Bash deny rules through the real tool executor',async t=>{
 const f=setup(t),{ToolRegistry}=await import('../src/tools/registry.js'),{invokeToolCall}=await import('../src/core/tool-executor.js');
 const {normalizePermissionRules,permissionDecision}=await import('../src/core/permission-rules.js');
 const tools=new ToolRegistry();tools.register(modProcessSpawn);let confirmations=0;const rules=normalizePermissionRules({deny:['Bash']});
 const result=await invokeToolCall({type:'tool_call',id:'denied-spawn',name:'process_spawn',input:{argv:[process.execPath,'-e','0']}},{...f.ctx,tools,confirm:async()=>{confirmations++;return true;},permissionDecision:call=>permissionDecision(rules,call,f.ctx.cwd,{})});
 assert.equal(result.isError,true);assert.equal(confirmations,0);assert.equal(backgroundManager.snapshots(f.ctx.sessionId).length,0);
});
