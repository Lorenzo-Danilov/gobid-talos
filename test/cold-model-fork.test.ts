import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync,writeFileSync,readdirSync,statSync,mkdirSync,symlinkSync,truncateSync,copyFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {Session,listSessions} from '../src/core/session.js';
import {buildConfig} from '../src/core/config.js';
import {MODEL_FRAME_INTERVAL_MS,flushSessionModelContext,saveSessionModelContext,sessionModelContext,captureModelRequest} from '../src/core/session-model-context.js';
import {MODEL_FRAME_MAX_BYTES,restoreSessionModelFrame} from '../src/core/session-model-store.js';
import {compiledForkMessages} from '../src/core/model-fork-context.js';
import {storageHealth} from '../src/core/storage-health.js';
import {ToolRegistry} from '../src/tools/registry.js';
import {ProviderRegistry} from '../src/providers/registry.js';
import {registerModServices} from '../src/tools/mod-services.js';
import {createHash} from 'node:crypto';
import type {CompletionRequest} from '../src/core/types.js';
function fixture(t:{after(fn:()=>void):void}){
 const root=mkdtempSync(join(tmpdir(),'cold-fork-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const config=buildConfig({cwd:root,model:'fixture/model',env:{TALOS_NO_GLOBAL_CONFIG:'1',TALOS_CONFIG_DIR:join(root,'config')}});
 const session=Session.create(join(root,'sessions'),'source');session.append({role:'user',content:[{type:'text',text:'Visible user request'}]});
 const req:CompletionRequest={model:'model',system:'PRIVATE_COMPOSED_SYSTEM',turnContext:'PRIVATE_TRANSIENT_CONTEXT',
  sessionId:session.id,messages:session.history(),tools:[{name:'read_file',description:'Original tool schema',inputSchema:{type:'object',properties:{path:{type:'string'}}}}],
  maxTokens:1000,effort:'medium',signal:new AbortController().signal};
 const save=()=>saveSessionModelContext(session,config,{model:'fixture/model',system:req.system,turnContext:req.turnContext,messages:session.history()},req);
 const file=join(session.directory,session.id,'model-request.json');return{root,config,session,req,save,file};
}
test('a fresh loaded session restores the exact private admitted request without adding transcript rows',t=>{
 const f=fixture(t),before=readFileSync(join(f.session.directory,f.session.id+'.jsonl'),'utf8');f.save();
 assert.equal(readFileSync(join(f.session.directory,f.session.id+'.jsonl'),'utf8'),before);
 assert.doesNotMatch(before,/PRIVATE_COMPOSED_SYSTEM|PRIVATE_TRANSIENT_CONTEXT|Original tool schema/);
 if(process.platform!=='win32')assert.equal(statSync(f.file).mode&0o777,0o600);
 f.session.append({role:'assistant',content:[{type:'text',text:'Completed after capture'}]});
 const loaded=Session.load(f.session.directory,f.session.id),ctx=sessionModelContext(loaded,f.config);
 assert.deepEqual(ctx.compiled?.request,captureModelRequest(f.req));assert.equal(ctx.system,f.req.system);assert.equal(ctx.turnContext,f.req.turnContext);
 assert.deepEqual(compiledForkMessages(ctx),loaded.history());assert.equal(listSessions(f.session.directory).length,1);
 assert.equal(loaded.history().filter(message=>message.role==='user').length,1);
 assert.equal(sessionModelContext(loaded,{...f.config,model:'fixture/other'}).compiled,undefined);
 assert.equal(sessionModelContext(loaded,{...f.config,system:'Changed base instructions'}).compiled,undefined);
});
test('successive captures replace one checkpoint and preserve the latest request only',t=>{
 const f=fixture(t);f.save();
 for(let i=0;i<3;i++){
  f.session.append({role:'user',content:[{type:'text',text:'Next '+i}]});
  (f.req as any).messages=f.session.history();(f.req as any).turnContext='Transient '+i;f.save();
 }
 assert.deepEqual(readdirSync(join(f.session.directory,f.session.id)),['model-request.json']);
 const loaded=Session.load(f.session.directory,f.session.id),restored=sessionModelContext(loaded,f.config);
 assert.deepEqual(restored.compiled?.request,captureModelRequest(f.req));assert.equal(restored.turnContext,'Transient 2');
});
test('missing, corrupt, checksum-mismatched and oversized checkpoints use the legacy path without breaking resume',t=>{
 const f=fixture(t);assert.equal(sessionModelContext(Session.load(f.session.directory,f.session.id),f.config).compiled,undefined);
 f.save();const valid=readFileSync(f.file,'utf8');
 for(const data of ['{truncated',valid.replace('PRIVATE_COMPOSED_SYSTEM','PRIVATE_TAMPERED_SYSTEM'),JSON.stringify({checksum:'bad',payload:{}})]){
  writeFileSync(f.file,data);const loaded=Session.load(f.session.directory,f.session.id);
  assert.equal(sessionModelContext(loaded,f.config).compiled,undefined);assert.equal(loaded.history().length,1);
 }
 writeFileSync(f.file,valid);truncateSync(f.file,MODEL_FRAME_MAX_BYTES+1);
 assert.equal(restoreSessionModelFrame(Session.load(f.session.directory,f.session.id)),undefined);
 assert.ok(storageHealth.snapshot(f.session.directory).some(issue=>issue.kind==='model-context'));
});
test('checkpoint identity and history digests prevent adoption after branch checkout or copying to another session',t=>{
 const f=fixture(t),first=f.session.head!;
 f.session.append({role:'user',content:[{type:'text',text:'Second source prompt'}]});(f.req as any).messages=f.session.history();f.save();
 const foreign=Session.create(f.session.directory,'foreign');for(const message of f.session.history())foreign.append(message);
 mkdirSync(join(f.session.directory,'foreign'));copyFileSync(f.file,join(f.session.directory,'foreign','model-request.json'));
 assert.equal(sessionModelContext(Session.load(f.session.directory,'foreign'),f.config).compiled,undefined);
 f.session.checkout(first);assert.equal(sessionModelContext(Session.load(f.session.directory,f.session.id),f.config).compiled,undefined);
 f.session.append({role:'user',content:[{type:'text',text:'Different branch with the same number of messages'}]});
 assert.equal(sessionModelContext(Session.load(f.session.directory,f.session.id),f.config).compiled,undefined);
});
test('invalid request schema is refused even when its checksum is internally consistent',t=>{
 const f=fixture(t);f.save();const original=readFileSync(f.file,'utf8');
 for(const mutate of [(payload:any)=>{payload.request.onDelta='Not data-only';},(payload:any)=>{payload.request.messages[0].content=[{type:'unknown'}];},
  (payload:any)=>{payload.request.tools[0].inputSchema='invalid';}]){
  const value=JSON.parse(original);mutate(value.payload);value.checksum=createHash('sha256').update(JSON.stringify(value.payload)).digest('hex');
  writeFileSync(f.file,JSON.stringify(value));assert.equal(restoreSessionModelFrame(Session.load(f.session.directory,f.session.id)),undefined);
 }
});
test('a valid checkpoint behind a file symlink is not restored',{skip:process.platform==='win32'},t=>{
 const f=fixture(t);f.save();const outside=join(f.root,'external-checkpoint.json');copyFileSync(f.file,outside);rmSync(f.file);symlinkSync(outside,f.file);
 assert.equal(restoreSessionModelFrame(Session.load(f.session.directory,f.session.id)),undefined);
 assert.equal(JSON.parse(readFileSync(outside,'utf8')).payload.sessionId,f.session.id);
});
test('symlinked data directories cannot redirect snapshot writes and failures retain the warm request',{skip:process.platform==='win32'},t=>{
 const f=fixture(t),outside=join(f.root,'outside');mkdirSync(outside);writeFileSync(join(outside,'model-request.json'),'OUTSIDE_SENTINEL');
 symlinkSync(outside,join(f.session.directory,f.session.id),'dir');assert.doesNotThrow(f.save);
 assert.equal(readFileSync(join(outside,'model-request.json'),'utf8'),'OUTSIDE_SENTINEL');
 assert.ok(sessionModelContext(f.session,f.config).compiled);
 assert.equal(sessionModelContext(Session.load(f.session.directory,f.session.id),f.config).compiled,undefined);
});
test('a restored fork retains captured tools and does not append its question to the saved conversation',async t=>{
 const f=fixture(t);f.save();f.session.append({role:'assistant',content:[{type:'text',text:'Final answer'}]});
 const resumed=Session.load(f.session.directory,f.session.id),tools=new ToolRegistry(),providers=new ProviderRegistry();let observed:CompletionRequest|undefined;
 providers.register({id:'fixture',models:['model'],complete:async request=>{observed=request;return{text:'Restored fork answer',toolCalls:[],stopReason:'end'};}});
 registerModServices(tools,()=>providers,()=>({...f.config,sessionDir:f.session.directory}));
 const before=readFileSync(join(f.session.directory,f.session.id+'.jsonl'),'utf8'),modelContext=sessionModelContext(resumed,f.config);
 const result=JSON.parse(String(await tools.get('model_complete')!.handler({fork:true,prompt:'Auxiliary resumed question'},
  {cwd:f.root,tools,sessionId:resumed.id,modelContext,signal:new AbortController().signal,confirm:async()=>true})));
 assert.equal(result.isAnswered,true);assert.equal(observed?.toolChoice,'none');assert.deepEqual(observed?.forkPrefix,captureModelRequest(f.req));
 assert.deepEqual(observed?.tools,f.req.tools);assert.equal(resumed.history().filter(message=>message.role==='user').length,1);
 const after=readFileSync(join(f.session.directory,f.session.id+'.jsonl'),'utf8');assert.ok(after.startsWith(before));
 assert.doesNotMatch(after,/Auxiliary resumed question|PRIVATE_COMPOSED_SYSTEM|PRIVATE_TRANSIENT_CONTEXT/);
});
test('a capture serializes the request once and keeps the frozen session history without copying it',t=>{
 const f=fixture(t),stringify=JSON.stringify;let requestSerializations=0;
 JSON.stringify=((value:unknown,...rest:unknown[])=>{if(value&&typeof value==='object'&&'request' in value)requestSerializations+=1;return (stringify as (...args:unknown[])=>string)(value,...rest);}) as typeof JSON.stringify;
 try{f.save();}finally{JSON.stringify=stringify;}
 assert.equal(requestSerializations,1);
 assert.equal(sessionModelContext(f.session,f.config).compiled?.history,f.session.history());
 const value=JSON.parse(readFileSync(f.file,'utf8'));
 assert.equal(readFileSync(f.file,'utf8'),JSON.stringify({checksum:createHash('sha256').update(JSON.stringify(value.payload)).digest('hex'),payload:value.payload}));
 assert.deepEqual(restoreSessionModelFrame(Session.load(f.session.directory,f.session.id))?.context.compiled?.request,captureModelRequest(f.req));
});

test('during a run the frame is written at most once per interval and the flush stores the latest request',t=>{
 const f=fixture(t),stored=()=>restoreSessionModelFrame(Session.load(f.session.directory,f.session.id))?.context.compiled?.request.maxTokens;
 const save=(maxTokens:number,now:number)=>saveSessionModelContext(f.session,f.config,{model:'fixture/model',system:f.req.system,messages:f.session.history()},{...f.req,maxTokens},f.config,now);
 save(1,1000);assert.equal(stored(),1);
 save(2,2000);save(3,3000);assert.equal(stored(),1);assert.equal(sessionModelContext(f.session,f.config).compiled?.request.maxTokens,3);
 flushSessionModelContext(f.session);assert.equal(stored(),3);
 writeFileSync(f.file,'intatto');flushSessionModelContext(f.session);assert.equal(readFileSync(f.file,'utf8'),'intatto');
 save(4,Date.now()+MODEL_FRAME_INTERVAL_MS);assert.equal(stored(),4);
});

test('una richiesta salvata non cambia se il messaggio originale cambia dopo',()=>{
 const part={type:'text' as const,text:'prima'},message={role:'user' as const,content:[part]};
 const request={model:'m',system:'s',messages:[message],tools:[],maxTokens:1,signal:new AbortController().signal} as CompletionRequest;
 const saved=captureModelRequest(request);part.text='dopo';
 assert.equal(JSON.stringify(saved.messages),JSON.stringify([{role:'user',content:[{type:'text',text:'prima'}]}]));
 assert.deepEqual(Object.keys(saved),['model','system','messages','tools','maxTokens']);
});
