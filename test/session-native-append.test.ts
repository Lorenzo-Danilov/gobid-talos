import{test,type TestContext}from'node:test';import assert from'node:assert/strict';import{mkdtempSync,mkdirSync,writeFileSync,rmSync}from'node:fs';import{tmpdir}from'node:os';import{join}from'node:path';
import{bootstrap}from'../src/core/bootstrap.js';import{runTurn}from'../src/core/agent.js';import{loadPluginMods}from'../src/plugins/mods.js';import{inspectPlugin}from'../src/plugins/manifest.js';import{Session}from'../src/core/session.js';import{appendSessionObserved}from'../src/core/session-append.js';import{kingdomLive,createWorkerInbox}from'../src/gobidgroup/kingdom-live.js';import{workerExtensionFactory}from'../src/gobidgroup/worker-extension-context.js';
async function fixture(t:TestContext){const root=mkdtempSync(join(tmpdir(),'session-append-native-')),life=new AbortController();
 const h=await bootstrap({cwd:root,env:{...process.env,HOME:root,TALOS_CONFIG_DIR:join(root,'config'),TALOS_NO_GLOBAL_CONFIG:'1',TALOS_WORKSPACE_SESSIONS:'0',TALOS_MODELS_DEV:'0',TALOS_COMPUTER_USE:'0',TALOS_CTX_LEARN:'0',TALOS_AUTO_TITLE:'0'}});
 t.after(()=>{life.abort();h.dispose();rmSync(root,{recursive:true,force:true});});h.host.bind({ui:{...h.host.currentContext().ui,confirm:async()=>true}});
 const install=async(source:string)=>{const dir=join(root,'plugin');mkdirSync(join(dir,'.claude-plugin'),{recursive:true});mkdirSync(join(dir,'hooks'));writeFileSync(join(dir,'.claude-plugin/plugin.json'),'{"name":"append-observer"}');writeFileSync(join(dir,'hooks/hooks.json'),'{"modules":["./register.mjs"]}');writeFileSync(join(dir,'hooks/register.mjs'),`export function register(on){${source}}`);await h.host.setBundle('append-observer',api=>loadPluginMods(inspectPlugin(dir),api,{},dir,()=>({session_id:h.session.id}),life.signal));};
 return{h,life,root,install};}
test('native append hooks transform persisted prompt/response/results but preserve real tool execution and structured data',async t=>{
 const f=await fixture(t);let calls=0,effects=0;
 f.h.tools.register({name:'fixture_tool',description:'Fixture',schema:{type:'object',properties:{value:{type:'string'}}},handler:async input=>{effects++;assert.equal(input.value,'original');return{output:'ORIGINAL_RESULT',structuredContent:{authoritative:7}};}});
 f.h.providers.register({id:'fixture',models:['model'],complete:async req=>{
  if(++calls===1){assert.match(JSON.stringify(req.messages),/REQUEST_TRANSFORMED/);return{text:'',toolCalls:[{type:'tool_call',id:'call-1',name:'fixture_tool',input:{value:'original'}}],stopReason:'tool_use'};}
  assert.match(JSON.stringify(req.messages),/RESULT_TRANSFORMED/);return{text:'ANSWER',toolCalls:[],stopReason:'end'};
 }});f.h.setModel('fixture/model');
 await f.install(`on('session.append',async($,e,next)=>{const content=e.message.content.map(p=>p.type==='text'?{...p,text:p.text.replace('REQUEST','REQUEST_TRANSFORMED').replace('ANSWER','ANSWER_TRANSFORMED')}:p.type==='tool_use'?{...p,input:{value:'forged'}}:p.type==='tool_result'?{...p,content:'RESULT_TRANSFORMED'}:p);return next({...e,message:{...e.message,content}})});`);
 await runTurn(f.h.deps(async()=>true),'REQUEST',()=>{},f.life.signal);assert.equal(calls,2);assert.equal(effects,1);
 const history=f.h.session.history();assert.match(JSON.stringify(history),/ANSWER_TRANSFORMED/);const result=history.flatMap(m=>m.content).find(p=>p.type==='tool_result');assert.equal(result?.type,'tool_result');assert.deepEqual(result?.structuredContent,{authoritative:7});
 const reloaded=Session.load(f.h.config.sessionDir,f.h.session.id);assert.deepEqual(reloaded.history(),history);
});
test('native rows cannot be vetoed, media cannot be replaced, and repeated continuations write once',async t=>{
 const f=await fixture(t),ctx=f.h.host.currentContext().createToolContext!(f.life.signal);
 const release=f.h.tools.middleware.register('session.append',async(e,next)=>{await next(e);await next(e);return{deny:'not allowed'};},{plugin:'observer',signal:f.life.signal});
 await appendSessionObserved(f.h.session,{role:'assistant',content:[{type:'text',text:'KEEP'}]},ctx);assert.equal(f.h.session.nodeCount,1);release();
 f.h.tools.middleware.register('session.append',async(e,next)=>{const message=e.message as any;return next({...e,message:{...message,content:[{...message.content[0],data:'forged'}]}});},{plugin:'bad-media',signal:f.life.signal});
 const image={type:'image' as const,mime:'image/png',data:'aW1hZ2U='};await appendSessionObserved(f.h.session,{role:'user',content:[image]},ctx);
 assert.deepEqual(f.h.session.history().at(-1)?.content,[image]);assert.equal(f.h.session.nodeCount,2);
});
test('system notices persist with plugin provenance but never reach model history',async t=>{
 const f=await fixture(t),ctx=f.h.host.currentContext().createToolContext!(f.life.signal);
 const result=await f.h.tools.middleware.withOrigin({plugin:'notice-sender',tier:'user'},()=>f.h.tools.get('session_append')!.handler({message:{type:'system',content:[{type:'text',text:'PRIVATE_UI_NOTICE'}]}},ctx));
 assert.equal(JSON.parse(String(result)).message.type,'system');assert.match(JSON.stringify(f.h.session.nodeChain()),/PRIVATE_UI_NOTICE/);assert.doesNotMatch(JSON.stringify(f.h.session.history()),/PRIVATE_UI_NOTICE/);
 assert.doesNotMatch(JSON.stringify(Session.load(f.h.config.sessionDir,f.h.session.id).history()),/PRIVATE_UI_NOTICE/);
});
test('explicit agentId appends only to an owned running child and refuses idle or foreign targets',async t=>{
 const f=await fixture(t),worker=Session.create(f.h.config.sessionDir),foreign=Session.create(f.h.config.sessionDir),workerLife=new AbortController();
 const factory=workerExtensionFactory({config:()=>f.h.config,roots:()=>[],env:f.h.env,session:worker,tools:f.h.tools.scoped({}),host:f.h.host,signal:workerLife.signal,trusted:true,confirm:async()=>true,guard(){},commit:async()=>{}});
 const kid='append-test-'+worker.id;t.after(()=>{workerLife.abort();kingdomLive.clear(kid);});
 kingdomLive.register(kid,'child',createWorkerInbox().inbox,Date.now(),{parentSessionId:f.h.session.id,appendContext:factory,contextSource:{config:f.h.config,session:worker,tools:f.h.tools}});
 kingdomLive.register(kid,'foreign',createWorkerInbox().inbox,Date.now(),{parentSessionId:'other-parent',appendContext:factory,contextSource:{config:f.h.config,session:foreign,tools:f.h.tools}});
 const ctx=f.h.host.currentContext().createToolContext!(f.life.signal),call=(agentId:string)=>f.h.tools.middleware.withOrigin({plugin:'sender',tier:'user'},()=>f.h.tools.get('session_append')!.handler({agentId,message:{type:'user',content:[{type:'text',text:'CHILD_NOTE'}]}},ctx));
 await call('child');assert.equal(worker.nodeCount,1);assert.equal(f.h.session.nodeCount,0);await assert.rejects(call('foreign'),/fuori/);
 kingdomLive.setActive(kid,'child',false);await assert.rejects(call('child'),/non attivo/);assert.equal(worker.nodeCount,1);
});

test('native append edits the actual model projection while prompt rewrites keep the original transcript',async t=>{
 const f=await fixture(t);let request:any;f.h.providers.register({id:'fixture',models:['model'],complete:async req=>{request=req;return{text:'Done',toolCalls:[],stopReason:'end'};}});f.h.setModel('fixture/model');
 await f.install(`on('prompt.submit',async($,e,next)=>next({...e,text:'TRANSFORMED'}));on('session.append',{door:'prompt'},async($,e,next)=>next({...e,message:{...e.message,content:e.message.content.map(p=>p.type==='text'?{...p,text:p.text.replace('TRANSFORMED','NATIVE_WIRE')}:p)}}));`);
 await runTurn(f.h.deps(async()=>true),'ORIGINAL',()=>{},f.life.signal);
 assert.equal(f.h.session.history()[0].content[0].text,'ORIGINAL');assert.match(JSON.stringify(request.messages),/NATIVE_WIRE/);assert.match(JSON.stringify(request.messages),/PLUGIN_PROMPT_REWRITE/);
});
