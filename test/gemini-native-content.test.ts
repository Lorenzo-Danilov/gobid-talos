import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {parseGeminiStream,toGeminiContents,GEMINI_SKIP_SIGNATURE} from '../src/providers/gemini-oauth.js';
import {bootstrap} from '../src/core/bootstrap.js';
import {runTurn} from '../src/core/agent.js';
import {Session} from '../src/core/session.js';
import type {CompletionRequest,Message} from '../src/core/types.js';
const req=():CompletionRequest=>({model:'gemini-fixture',system:'',messages:[],tools:[],maxTokens:100,signal:new AbortController().signal});
const parts=[{thought:true,text:'provider summary'},{text:'Answer ',thoughtSignature:'text-signature'},{text:'done'},{text:'',thoughtSignature:'empty-signature'},{functionCall:{id:'call',name:'demo',args:{value:1}},thoughtSignature:'call-signature'}];
const chunk=(value:unknown)=>'data: '+JSON.stringify(value)+'\n\n';
const source=(values:unknown[])=>new Response(values.map(chunk).join('')).body!;
const events=(finish='STOP')=>parts.map((part,index)=>({response:{candidates:[{content:{role:'model',parts:[part]},...(index===parts.length-1?{finishReason:finish}:{})}]}}));
const normalized=(turn:Awaited<ReturnType<typeof parseGeminiStream>>):Message=>({role:'assistant',content:[{type:'text',text:turn.text},...turn.toolCalls],...(turn.nativeContent?{nativeContent:turn.nativeContent}:{})});

test('Gemini native parts retain text signatures, empty parts, thought summaries and tool identity in order',async()=>{
 const turn=await parseGeminiStream(source(events()),req());assert.equal(turn.text,'Answer done');assert.equal(turn.stopReason,'tool_use');
 assert.deepEqual(turn.nativeContent?.blocks,parts);
 const message=normalized(turn),contents=toGeminiContents([message,{role:'tool',content:[{type:'tool_result',callId:'call',output:'observed',isError:false}]}],'gemini-fixture');
 assert.deepEqual(contents[0]?.parts,parts);assert.equal((contents[1]?.parts[0]?.functionResponse as any).name,'demo');
 assert.equal(toGeminiContents([message,message],'gemini-fixture').length,2);
 const different=toGeminiContents([message],'different-model');assert.equal(different[0]?.parts[1]?.thoughtSignature,GEMINI_SKIP_SIGNATURE);
 const rewritten=toGeminiContents([{...message,content:[{type:'text',text:'Changed'},...turn.toolCalls]}],'gemini-fixture');
 assert.equal(rewritten[0]?.parts[1]?.thoughtSignature,GEMINI_SKIP_SIGNATURE);
 assert.ok(!JSON.stringify(rewritten).includes('provider summary'));
 assert.doesNotThrow(()=>toGeminiContents([{...message,nativeContent:{...message.nativeContent!,blocks:null as any}}],'gemini-fixture'));
});

test('Gemini EOF, malformed chunks, provider errors and unsupported finishes never expose executable calls',async()=>{
 for(const body of [source(events().map((event:any)=>({response:{candidates:[{content:event.response.candidates[0].content}]}}))),new Response(chunk({response:{candidates:[{content:{parts:[parts[4]]}}]}})+'data: {bad}\n\n').body!,source([{error:{code:500}}]),source(events('SAFETY')),source(events('UNSUPPORTED'))]){
  const turn=await parseGeminiStream(body,req());assert.equal(turn.stopReason,'error');assert.deepEqual(turn.toolCalls,[]);assert.equal(turn.nativeContent,undefined);
 }
 const max=await parseGeminiStream(source(events('MAX_TOKENS')),req());assert.equal(max.stopReason,'max_tokens');assert.equal(max.nativeContent,undefined);
 const aborted=new AbortController();aborted.abort();await assert.rejects(parseGeminiStream(source(events()),{...req(),signal:aborted.signal}));
});

test('Gemini unknown parts are archived but not replayed and capture limits do not invent signatures',async()=>{
 const unknown={futureField:{original:true}};
 const turn=await parseGeminiStream(source([{candidates:[{content:{parts:[unknown,{text:'Answer'}]},finishReason:'STOP'}]}]),req());
 assert.deepEqual(turn.nativeContent?.blocks[0],unknown);
 assert.deepEqual(toGeminiContents([normalized(turn)],'gemini-fixture')[0]?.parts,[{text:'Answer'}]);
 const huge=await parseGeminiStream(source([{candidates:[{content:{parts:[{text:'x'.repeat(4*1024*1024+1)}]},finishReason:'STOP'}]}]),req());
 assert.equal(huge.nativeContent,undefined);assert.equal(huge.stopReason,'end');
});

test('Gemini parts persist through the agent and cold session reload without becoming visible answer text',async t=>{
 const root=mkdtempSync(join(tmpdir(),'gemini-native-agent-')),life=new AbortController();
 const h=await bootstrap({cwd:root,env:{...process.env,HOME:root,TALOS_CONFIG_DIR:join(root,'config'),TALOS_NO_GLOBAL_CONFIG:'1',TALOS_MODELS_DEV:'0',TALOS_WORKSPACE_SESSIONS:'0',TALOS_COMPUTER_USE:'0',TALOS_CTX_LEARN:'0',TALOS_AUTO_TITLE:'0'}});
 t.after(()=>{life.abort();h.dispose();rmSync(root,{recursive:true,force:true});});
 const simple=parts.slice(0,4);
 h.providers.register({id:'fixture',models:['gemini-fixture'],complete:async request=>parseGeminiStream(source([{candidates:[{content:{parts:simple},finishReason:'STOP'}]}]),request)});h.setModel('fixture/gemini-fixture');
 await runTurn(h.deps(async()=>true),'Give a short answer',()=>{},life.signal);
 const loaded=Session.load(h.config.sessionDir,h.session.id),message=loaded.history().find(row=>row.nativeContent?.format==='gemini');
 assert.ok(message);assert.deepEqual(toGeminiContents([message],'gemini-fixture')[0]?.parts,simple);
 assert.ok(!JSON.stringify(message.content).includes('provider summary'));
});


test('a dropped Gemini stream after a tool part produces no executable calls',async()=>{
 let sent=false;const encoder=new TextEncoder();
 const body=new ReadableStream<Uint8Array>({pull(controller){if(!sent){sent=true;controller.enqueue(encoder.encode(chunk({candidates:[{content:{parts:[parts[4]]}}]})));}else controller.error(new Error('connection lost'));}});
 const turn=await parseGeminiStream(body,req());assert.equal(turn.stopReason,'error');assert.deepEqual(turn.toolCalls,[]);assert.equal(turn.nativeContent,undefined);
});
