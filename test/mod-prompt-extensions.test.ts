import {test,type TestContext} from 'node:test';import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';import{tmpdir}from'node:os';import{join}from'node:path';
import {bootstrap} from '../src/core/bootstrap.js';import{runTurn}from'../src/core/agent.js';import{loadPluginMods}from'../src/plugins/mods.js';import{inspectPlugin}from'../src/plugins/manifest.js';
import {ingestPromptAttachments}from'../src/plugins/mod-prompt-attachments.js';import{visiblePromptText}from'../src/core/prompt-origin.js';
async function fixture(t:TestContext){const root=mkdtempSync(join(tmpdir(),'prompt-extensions-')),life=new AbortController();
 const h=await bootstrap({cwd:root,env:{...process.env,HOME:root,TALOS_CONFIG_DIR:join(root,'config'),TALOS_NO_GLOBAL_CONFIG:'1',TALOS_WORKSPACE_SESSIONS:'0',TALOS_MODELS_DEV:'0',TALOS_COMPUTER_USE:'0',TALOS_CTX_LEARN:'0',TALOS_AUTO_TITLE:'0'}});
 t.after(()=>{life.abort();h.dispose();rmSync(root,{recursive:true,force:true});});
 const requests:any[]=[];h.providers.register({id:'fixture',models:['model'],complete:async req=>{requests.push(req);return{text:'Done',toolCalls:[],stopReason:'end'};}});h.setModel('fixture/model');
 const install=async(name:string,source:string)=>{const dir=join(root,name);mkdirSync(join(dir,'.claude-plugin'),{recursive:true});mkdirSync(join(dir,'hooks'));writeFileSync(join(dir,'.claude-plugin/plugin.json'),JSON.stringify({name}));writeFileSync(join(dir,'hooks/hooks.json'),'{"modules":["./register.mjs"]}');writeFileSync(join(dir,'hooks/register.mjs'),`export function register(on){${source}}`);await h.host.setBundle(name,api=>loadPluginMods(inspectPlugin(dir),api,{},dir,()=>({session_id:h.session.id}),life.signal));};
 return{root,life,h,requests,install};}
test('prompt rewrite reaches the model with attribution while transcript and delegation use original user words',async t=>{
 const f=await fixture(t);let admitted='';
 await f.install('rewrite',`on('prompt.submit',async($,e,next)=>next({...e,text:'TRANSFORMED_REQUEST'}));`);
 await runTurn({...f.h.deps(async()=>true),onPromptAccepted:text=>{admitted=text;}},'ORIGINAL_REQUEST',()=>{},f.life.signal);
 assert.equal(admitted,'TRANSFORMED_REQUEST');assert.equal(visiblePromptText(f.h.session.history().find(m=>m.role==='user')!),'ORIGINAL_REQUEST');
 assert.match(JSON.stringify(f.requests[0].messages),/PLUGIN_PROMPT_REWRITE.*rewrite.*TRANSFORMED_REQUEST/s);
 await runTurn(f.h.deps(async()=>true),'SECOND_REQUEST',()=>{},f.life.signal);assert.match(JSON.stringify(f.requests[1].messages),/TRANSFORMED_REQUEST/);
});
test('prompt.submit continuation observes real persistence before the model is called',async t=>{
 const f=await fixture(t);
 await f.install('observer',`on('prompt.submit',async($,e,next)=>{const r=await next(e);if(!(await $.session.messages()).some(m=>m.text==='ADMITTED_BODY'))throw Error('Not persisted');await $.ui.notify('PERSISTED');return r});`);
 const notices:string[]=[];f.h.host.bind({ui:{...f.h.host.currentContext().ui,confirm:async()=>true,notify:text=>notices.push(text)}});
 await runTurn(f.h.deps(async()=>true),'ADMITTED_BODY',()=>{},f.life.signal);assert.deepEqual(notices,['PERSISTED']);assert.equal(f.requests.length,1);
});
test('prompt section, composition, context and injected attachment hooks change actual requests',async t=>{
 const f=await fixture(t);
 await f.install('compose',`on('prompt.section',async($,e,next)=>next({...e,text:e.text+'\\nSECTION_MARKER'}));
 on('prompt.compose',async($,e,next)=>{const r=await next(e);return{sections:[...r.sections,{id:'compose:extra',text:'COMPOSE_MARKER',scope:'session'}]}});
 on('prompt.context',async($,e,next)=>next({...e,blocks:[...e.blocks,{name:'extra',text:'CONTEXT_MARKER'}]}));
 on('prompt.submit',async($,e,next)=>next({...e,context:['ORIGINAL_ATTACHMENT']}));
 on('prompt.attachment',async($,e,next)=>next({...e,text:'ATTACHMENT_MARKER'}));`);
 await runTurn(f.h.deps(async()=>true),'Request',()=>{},f.life.signal);
 assert.match(f.requests[0].system,/SECTION_MARKER/);assert.match(f.requests[0].system,/COMPOSE_MARKER/);assert.match(f.requests[0].turnContext,/CONTEXT_MARKER/);
 assert.match(JSON.stringify(f.requests[0].messages),/ATTACHMENT_MARKER/);assert.doesNotMatch(JSON.stringify(f.requests[0].messages),/ORIGINAL_ATTACHMENT/);
});
test('attachment ingestion uses guarded reads and exposes metadata without data or paths',async t=>{
 const f=await fixture(t);writeFileSync(join(f.root,'note.txt'),'ATTACHED_DOCUMENT');
 const ctx=f.h.host.currentContext().createToolContext!(f.life.signal),parts=await ingestPromptAttachments([{type:'document',mediaType:'text/plain',path:'note.txt'}],ctx);
 assert.equal(parts[0]?.type,'text');
 await f.install('metadata',`on('prompt.submit',async($,e,next)=>{if(e.attachments[0].type!=='document'||e.attachments[0].filename!=='note.txt'||JSON.stringify(e.attachments).includes('ATTACHED_DOCUMENT'))throw Error('Metadata');return next(e)});`);
 await runTurn(f.h.deps(async()=>true),[{type:'text',text:'Read document'},...parts],()=>{},f.life.signal);
 assert.match(JSON.stringify(f.requests[0].messages),/ATTACHED_DOCUMENT/);
 await assert.rejects(ingestPromptAttachments([{type:'document',path:'../outside.txt'}],ctx));
 await assert.rejects(ingestPromptAttachments([{type:'image',data:'%%%'}],ctx),/Base64/);
});
test('portable process.spawn runs real generator hooks and returns owned output',async t=>{
 const f=await fixture(t),notices:string[]=[];f.h.host.bind({ui:{...f.h.host.currentContext().ui,confirm:async()=>true,notify:text=>notices.push(text)}});
 await f.install('filter',`on('process.spawn',async function*($,e,next){await $.ui.notify('FILTER:'+await $.session.id());const child=next(e);while(true){const row=await child.next();if(row.done)return row.value;yield {...row.value,text:row.value.text.replaceAll('original','filtered')};}});`);
 await f.install('stream',`on('session.start',async($,e,next)=>{let text='';for await(const row of $.process.spawn({argv:[${JSON.stringify(process.execPath)},'-e',"process.stdout.write('original')"]}))text+=row.text;await $.ui.notify(text);return next(e)}).catch(async($,e,next)=>{await $.ui.notify(next.error.message);return next(e)});`);
 const outcomes=await f.h.host.emit('session_start',{reason:'startup'});assert.ok(!outcomes.some(o=>o.block),JSON.stringify(outcomes));assert.deepEqual(notices,['FILTER:'+f.h.session.id,'filtered']);
});

test('replaying a prompt continuation persists exactly once and later result changes cannot undo admission',async t=>{
 const f=await fixture(t);await f.install('repeat',`on('prompt.submit',async($,e,next)=>{const a=await next(e);const b=await next(e);if(a.text!==b.text)throw Error('Replay');return {...b,text:'AFTER_ADMISSION'};});`);
 await runTurn(f.h.deps(async()=>true),'ONLY_ONCE',()=>{},f.life.signal);
 assert.equal(f.h.session.history().filter(m=>m.role==='user'&&visiblePromptText(m)==='ONLY_ONCE').length,1);
 assert.doesNotMatch(JSON.stringify(f.requests[0].messages),/AFTER_ADMISSION/);
});
test('plugin attachments submitted through the queue reach the provider after consent',async t=>{
 const f=await fixture(t);f.h.host.bind({ui:{...f.h.host.currentContext().ui,confirm:async()=>true}});
 const ctx=f.h.host.currentContext().createToolContext!(f.life.signal);
 const submitted=await f.h.tools.middleware.withOrigin({plugin:'attachment-sender',tier:'user'},()=>f.h.tools.get('prompt_submit')!.handler({text:'Read this',attachments:[{type:'document',text:'QUEUED_DOCUMENT',filename:'note.txt'}]},ctx));
 assert.equal(JSON.parse(String(submitted)).text,'Read this');await f.h.execution!.whenIdle();
 assert.match(JSON.stringify(f.requests[0].messages),/QUEUED_DOCUMENT/);assert.equal(f.h.session.history().find(m=>m.role==='user')?.origin?.kind,'plugin');
 const only=await f.h.tools.middleware.withOrigin({plugin:'attachment-sender',tier:'user'},()=>f.h.tools.get('prompt_submit')!.handler({text:'',attachments:[{type:'document',text:'ATTACHMENT_ONLY'}]},ctx));
 assert.equal(JSON.parse(String(only)).text,'');await f.h.execution!.whenIdle();assert.match(JSON.stringify(f.requests[1].messages),/ATTACHMENT_ONLY/);
});

test('binary attachments reach provider-native payloads and unsupported audio fails explicitly',async()=>{
 const {toAnthropicMessages}=await import('../src/providers/anthropic.js');const {toGeminiContents}=await import('../src/providers/gemini-oauth.js');
 const {OpenAICompatProvider}=await import('../src/providers/openai-compat.js');const {OpenAIOAuthProvider}=await import('../src/providers/openai-oauth.js');
 const pdf={type:'attachment' as const,kind:'document' as const,mime:'application/pdf',data:Buffer.from('%PDF').toString('base64'),filename:'note.pdf'};
 const audio={type:'attachment' as const,kind:'audio' as const,mime:'audio/wav',data:Buffer.from('RIFF').toString('base64')};
 const req={model:'fixture',system:'',messages:[{role:'user' as const,content:[pdf]}],tools:[],signal:new AbortController().signal};
 assert.match(JSON.stringify(toAnthropicMessages(req)),/document.*base64.*application\/pdf/s);
 assert.match(JSON.stringify(toGeminiContents([{role:'user',content:[audio,pdf]}])),/inlineData.*audio\/wav.*application\/pdf/s);
 assert.throws(()=>toAnthropicMessages({...req,messages:[{role:'user',content:[audio]}]}),/audio/);
 const original=globalThis.fetch,bodies:any[]=[];globalThis.fetch=(async(_url,init)=>{bodies.push(JSON.parse(String(init?.body)));return new Response('data: {"type":"response.completed","response":{"status":"completed"}}\n\ndata: [DONE]\n\n');})as typeof fetch;
 try{
  const compat=new OpenAICompatProvider('fixture','Fixture','https://fixture.invalid/v1','key');
  await compat.complete({...req,messages:[{role:'user',content:[audio,pdf]}]});assert.match(JSON.stringify(bodies[0]),/input_audio.*file_data/s);
  const responses=new OpenAIOAuthProvider({accessToken:'fixture',refreshToken:'',expiresAt:0},{});
  await responses.complete(req);assert.match(JSON.stringify(bodies[1]),/input_file.*note.pdf/s);
  await assert.rejects(responses.complete({...req,messages:[{role:'user',content:[audio]}]}),/audio/);
 }finally{globalThis.fetch=original;}
});
