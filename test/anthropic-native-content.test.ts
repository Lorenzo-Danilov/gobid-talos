import {AnthropicOAuthProvider} from '../src/providers/anthropic-oauth.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {parseAnthropicStream,toAnthropicMessages,applyMessageCache,AnthropicProvider} from '../src/providers/anthropic.js';
import {Session} from '../src/core/session.js';
import {bootstrap} from '../src/core/bootstrap.js';
import {runTurn} from '../src/core/agent.js';
import type {CompletionRequest} from '../src/core/types.js';
const start=(index:number,content_block:Record<string,unknown>)=>({type:'content_block_start',index,content_block});
const delta=(index:number,type:string,value:Record<string,unknown>)=>({type:'content_block_delta',index,delta:{type,...value}});
const stop=(index:number)=>({type:'content_block_stop',index});
const terminal=[{type:'message_delta',delta:{stop_reason:'end_turn'}},{type:'message_stop'}];
const events=()=>[
 start(0,{type:'thinking',thinking:'',signature:''}),delta(0,'thinking_delta',{thinking:'provider summary'}),delta(0,'signature_delta',{signature:'sig-'}),delta(0,'signature_delta',{signature:'opaque'}),stop(0),
 start(1,{type:'redacted_thinking',data:'opaque-ciphertext'}),stop(1),
 start(2,{type:'future_kind',data:{original:true}}),stop(2),
 start(3,{type:'text',text:''}),delta(3,'text_delta',{text:'Answer'}),stop(3),...terminal];
const knownEvents=()=>events().filter(event=>!(('index' in event)&&event.index===2)).map(event=>('index' in event)&&event.index===3?{...event,index:2}:event);
const stream=(values:unknown[])=>new Response(values.map(value=>'data: '+JSON.stringify(value)+'\n\n').join('')).body!;
const parse=(values=events())=>parseAnthropicStream(stream(values),undefined,undefined,undefined,undefined,'claude-fixture');
const req=(messages:CompletionRequest['messages'],model='claude-fixture'):CompletionRequest=>({model,system:'',messages,tools:[],maxTokens:20,signal:new AbortController().signal});

test('Anthropic stream collects signed thinking, redacted and unknown closed blocks in order',async()=>{
 const turn=await parse();assert.equal(turn.text,'Answer');assert.ok(turn.nativeContent);
 assert.deepEqual(turn.nativeContent.blocks.map(block=>block.type),['thinking','redacted_thinking','future_kind','text']);
 assert.deepEqual(turn.nativeContent.blocks[0],{type:'thinking',thinking:'provider summary',signature:'sig-opaque'});
 const message={role:'assistant' as const,content:[{type:'text' as const,text:turn.text}],nativeContent:turn.nativeContent};
 assert.deepEqual((toAnthropicMessages(req([message]))[0] as any).content,[{type:'text',text:'Answer'}],'unknown kinds are archived but not blindly replayed');
 assert.deepEqual((toAnthropicMessages(req([message],'different-model'))[0] as any).content,[{type:'text',text:'Answer'}]);
 assert.deepEqual((toAnthropicMessages(req([{...message,content:[{type:'text',text:'Rewritten'}]}]))[0] as any).content,[{type:'text',text:'Rewritten'}]);
 const cached=applyMessageCache([{role:'assistant',content:[turn.nativeContent.blocks[0]]}]) as any[];
 assert.equal(cached[0].content[0].cache_control,undefined);
});

test('incomplete blocks, missing signatures, unknown deltas, malformed JSON and capture budgets never produce native replay evidence',async()=>{
 for(const values of [
  events().slice(0,-2),events().filter(event=>event.type!=='content_block_stop'),
  events().filter(event=>!(event.type==='content_block_delta'&&(event as any).delta.type==='signature_delta')),
  [start(0,{type:'future_kind'}),delta(0,'future_delta',{value:'unknown'}),stop(0),...terminal],
  [start(0,{type:'text',text:''}),delta(0,'text_delta',{text:'x'.repeat(4*1024*1024+1)}),stop(0),...terminal],
 ])assert.equal((await parse(values)).nativeContent,undefined);
});

test('tool input fragments are retained in the native block without replaying a tool',async()=>{
 const values=[start(0,{type:'tool_use',id:'call',name:'demo',input:{}}),delta(0,'input_json_delta',{partial_json:'{"value":'}),delta(0,'input_json_delta',{partial_json:'1}'}),stop(0),...terminal];
 const turn=await parse(values);assert.equal(turn.toolCalls.length,1);assert.deepEqual(turn.nativeContent?.blocks[0]?.input,{value:1});
 assert.equal((await parse([start(0,{type:'tool_use',id:'call',name:'demo',input:{}}),delta(0,'input_json_delta',{partial_json:'{' }),stop(0),...terminal])).nativeContent,undefined);
});

test('the agent saves provider evidence across a cold session reload and reuses it on the next compatible request',async t=>{
 const root=mkdtempSync(join(tmpdir(),'native-stream-agent-')),life=new AbortController();
 const h=await bootstrap({cwd:root,env:{...process.env,HOME:root,TALOS_CONFIG_DIR:join(root,'config'),TALOS_NO_GLOBAL_CONFIG:'1',TALOS_MODELS_DEV:'0',TALOS_WORKSPACE_SESSIONS:'0',TALOS_COMPUTER_USE:'0',TALOS_CTX_LEARN:'0',TALOS_AUTO_TITLE:'0'}});
 t.after(()=>{life.abort();h.dispose();rmSync(root,{recursive:true,force:true});});
 h.providers.register({id:'fixture',models:['claude-fixture'],complete:async()=>parse(knownEvents())});h.setModel('fixture/claude-fixture');
 await runTurn(h.deps(async()=>true),'Give a short answer',()=>{},life.signal);
 const loaded=Session.load(h.config.sessionDir,h.session.id),message=loaded.history().find(row=>row.role==='assistant'&&row.nativeContent);
 assert.ok(message);assert.equal(message.nativeContent?.blocks[0]?.signature,'sig-opaque');
 assert.deepEqual((toAnthropicMessages(req([message]))[0] as any).content,message.nativeContent?.blocks);
 assert.equal(message.content.some(part=>part.type==='text'&&part.text.includes('provider summary')),false);
});


test('API-key and OAuth providers both collect and replay complete known native blocks',async t=>{
 const original=globalThis.fetch;t.after(()=>{globalThis.fetch=original;});let calls=0;
 globalThis.fetch=async()=>{calls++;return new Response(knownEvents().map(event=>'data: '+JSON.stringify(event)+'\n\n').join(''));};
 for(const provider of [new AnthropicProvider('fixture'),new AnthropicOAuthProvider({accessToken:'fixture',refreshToken:'',expiresAt:0},{TALOS_CONTEXT_1M:'0'})]){
  const turn=await provider.complete(req([{role:'user',content:[{type:'text',text:'Question'}]}]));assert.ok(turn.nativeContent);
  const content=[{type:'text' as const,text:turn.text}];
  assert.deepEqual((toAnthropicMessages(req([{role:'assistant',content,nativeContent:turn.nativeContent}]))[0] as any).content,turn.nativeContent.blocks);
 }
 assert.equal(calls,2);
});

test('a call with an alternative field name runs and keeps its signed thinking for the next request',async t=>{
 const root=mkdtempSync(join(tmpdir(),'native-alias-')),life=new AbortController();writeFileSync(join(root,'a.txt'),'contenuto letto');
 const h=await bootstrap({cwd:root,env:{...process.env,HOME:root,TALOS_CONFIG_DIR:join(root,'config'),TALOS_NO_GLOBAL_CONFIG:'1',TALOS_MODELS_DEV:'0',TALOS_WORKSPACE_SESSIONS:'0',TALOS_COMPUTER_USE:'0',TALOS_CTX_LEARN:'0',TALOS_AUTO_TITLE:'0'}});
 t.after(()=>{life.abort();h.dispose();rmSync(root,{recursive:true,force:true});});
 const requests:CompletionRequest[]=[];
 const reading=[start(0,{type:'thinking',thinking:'',signature:''}),delta(0,'thinking_delta',{thinking:'leggo'}),delta(0,'signature_delta',{signature:'firma'}),stop(0),
  start(1,{type:'tool_use',id:'call',name:'read_file',input:{}}),delta(1,'input_json_delta',{partial_json:'{"file_path":"a.txt"}'}),stop(1),{type:'message_delta',delta:{stop_reason:'tool_use'}},{type:'message_stop'}];
 h.providers.register({id:'fixture',models:['claude-fixture'],complete:async request=>{requests.push(request);return parse(requests.length===1?reading:knownEvents());}});h.setModel('fixture/claude-fixture');
 await runTurn(h.deps(async()=>true),'Read a.txt',()=>{},life.signal);
 assert.ok(requests.length>=2);
 const wire=toAnthropicMessages({...requests[1]!,model:'claude-fixture'}) as {role:string;content:Record<string,unknown>[]}[];
 const assistant=wire.find(message=>message.role==='assistant')!;
 assert.deepEqual(assistant.content[0],{type:'thinking',thinking:'leggo',signature:'firma'});
 assert.match(JSON.stringify(wire),/contenuto letto/);
});
