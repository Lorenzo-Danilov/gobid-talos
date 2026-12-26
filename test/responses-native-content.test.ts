import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {parseResponsesStream,toResponsesInput,OpenAIOAuthProvider} from '../src/providers/openai-oauth.js';
import {bootstrap} from '../src/core/bootstrap.js';
import {runTurn} from '../src/core/agent.js';
import {Session} from '../src/core/session.js';
import type {CompletionRequest,Message} from '../src/core/types.js';
const request=():CompletionRequest=>({model:'gpt-fixture',system:'System',turnContext:'Context',messages:[{role:'user',content:[{type:'text',text:'Question'}]}],tools:[],maxTokens:100,signal:new AbortController().signal});
const reasoning={type:'reasoning',id:'rs_1',status:'completed',summary:[{type:'summary_text',text:'Provider summary'}],encrypted_content:'FINAL_CIPHER'};
const message={type:'message',id:'msg_1',role:'assistant',status:'completed',phase:'final_answer',content:[{type:'output_text',text:'Answer',annotations:[]}]};
const call={type:'function_call',id:'fc_1',call_id:'call-1',name:'demo',arguments:'{"value":1}',status:'completed'};
const events=(tools=false)=>[
 {type:'response.output_item.added',output_index:0,item:{...reasoning,status:'in_progress',encrypted_content:'PARTIAL_CIPHER'}},
 {type:'response.output_item.done',output_index:0,item:reasoning},
 {type:'response.output_text.delta',delta:'Answer'},
 {type:'response.output_item.done',output_index:1,item:message},
 ...(tools?[{type:'response.output_item.done',output_index:2,item:call}]:[]),
 {type:'response.completed',response:{status:'completed',output:[reasoning,message,...(tools?[call]:[])]}},
];
const stream=(values:unknown[])=>new Response(values.map(value=>'data: '+JSON.stringify(value)+'\n\n').join('')).body!;
const parse=(values=events(),req=request())=>parseResponsesStream(stream(values),undefined,undefined,req,'chatgpt');
const row=(turn:Awaited<ReturnType<typeof parse>>):Message=>({role:'assistant',content:[{type:'text',text:turn.text},...turn.toolCalls],nativeContent:turn.nativeContent});

test('Responses keeps final encrypted reasoning, message phase and tool identity in output order',async()=>{
 const req=request(),turn=await parse(events(true),req);assert.deepEqual(turn.nativeContent?.blocks,[reasoning,message,call]);
 const follow={...req,messages:[...req.messages,row(turn),{role:'tool' as const,content:[{type:'tool_result' as const,callId:'call-1',output:'observed',isError:false}]}]};
 const input=toResponsesInput(follow,'chatgpt') as any[];
 assert.deepEqual(input.slice(1,4),[reasoning,message,call]);assert.equal(input[4].type,'function_call_output');assert.equal(input[4].call_id,'call-1');
 assert.ok(!JSON.stringify(input).includes('PARTIAL_CIPHER'));
 assert.ok(!JSON.stringify(toResponsesInput(follow)).includes('FINAL_CIPHER'),'API-key counting and unscoped serializers do not receive ChatGPT state');
 for(const changed of [{...follow,model:'other'},{...follow,system:'Changed'},{...follow,turnContext:'Changed'},{...follow,tools:[{name:'new',description:'New',inputSchema:{type:'object'}}]},
  {...follow,messages:[{role:'user' as const,content:[{type:'text' as const,text:'Changed'}]},row(turn)]},
  {...follow,messages:[...req.messages,{...row(turn),content:[{type:'text' as const,text:'Rewritten'}]}]}])
  assert.ok(!JSON.stringify(toResponsesInput(changed,'chatgpt')).includes('FINAL_CIPHER'));
});

test('encrypted content is dropped when the ChatGPT account changes and kept otherwise',async t=>{
 const original=globalThis.fetch;t.after(()=>{globalThis.fetch=original;});const bodies:any[]=[];
 globalThis.fetch=async(_url,init)=>{bodies.push(JSON.parse(String(init?.body)));return new Response(events().map(event=>'data: '+JSON.stringify(event)+'\n\n').join(''));};
 const account=(accountId?:string)=>new OpenAIOAuthProvider({accessToken:'fixture',refreshToken:'',expiresAt:0,...(accountId?{accountId}:{})},{}),req=request();
 const turn=await account('first').complete(req),follow={...req,messages:[...req.messages,row(turn)]};
 assert.match(turn.nativeContent!.account!,/^[a-f0-9]{64}$/);assert.ok(!JSON.stringify(turn.nativeContent).includes('first'));
 const cipherSent=async(id:string|undefined,value=follow)=>{await account(id).complete(value);return JSON.stringify(bodies.at(-1).input).includes('FINAL_CIPHER');};
 assert.equal(await cipherSent('first'),true);assert.equal(await cipherSent('second'),false);
 assert.ok(JSON.stringify(bodies.at(-1).input).includes('Answer'),'the readable answer stays');
 assert.equal(await cipherSent(undefined),true);
 const old=await account().complete(req);assert.equal(old.nativeContent!.account,undefined);
 assert.equal(await cipherSent('second',{...req,messages:[...req.messages,row(old)]}),true,'records saved before this check stay valid');
});

test('only completed, coherent and bounded native item sets can be replayed',async()=>{
 for(const values of [events().slice(0,-1),[...events().slice(0,-1),{type:'response.incomplete',response:{incomplete_details:{reason:'max_output_tokens'}}}],
  [...events().slice(0,-1),{type:'response.failed',response:{error:{message:'failed'}}}],
  events().map(event=>event.type==='response.completed'?{...event,response:{status:'completed',output:[reasoning,{...message,content:[{type:'output_text',text:'Different'}]}]}}:event),
  events().map(event=>event.type==='response.completed'?{...event,response:{status:'completed',output:[{...reasoning,encrypted_content:'x'.repeat(4*1024*1024+1)},message]}}:event),
 ])assert.equal((await parse(values)).nativeContent,undefined);
 const addedOnly=await parse([{type:'response.output_item.added',output_index:0,item:reasoning},{type:'response.completed',response:{status:'completed'}}]);assert.equal(addedOnly.nativeContent,undefined);
 const noCipher=await parse(events().map(event=>event.type==='response.completed'?{...event,response:{status:'completed',output:[{...reasoning,encrypted_content:null},message]}}:event.type==='response.output_item.done'&&event.output_index===0?{...event,item:{...reasoning,encrypted_content:null}}:event));
 assert.ok(noCipher.nativeContent);assert.ok(!JSON.stringify(toResponsesInput({...request(),messages:[...request().messages,row(noCipher)]},'chatgpt')).includes('rs_1'));
});

test('the ChatGPT provider requests encrypted content and round-trips it after the first response',async t=>{
 const original=globalThis.fetch;t.after(()=>{globalThis.fetch=original;});const bodies:any[]=[];
 globalThis.fetch=async(_url,init)=>{bodies.push(JSON.parse(String(init?.body)));return new Response(events().map(event=>'data: '+JSON.stringify(event)+'\n\n').join(''));};
 const provider=new OpenAIOAuthProvider({accessToken:'fixture',refreshToken:'',expiresAt:0},{}),req=request();
 const turn=await provider.complete(req);await provider.complete({...req,messages:[...req.messages,row(turn)]});
 assert.deepEqual(bodies[0].include,['reasoning.encrypted_content']);assert.deepEqual(bodies[1].input.slice(1,3),[reasoning,message]);
});

test('Responses native state persists through the agent and a cold resume without entering visible answer text',async t=>{
 const root=mkdtempSync(join(tmpdir(),'responses-native-agent-')),life=new AbortController();
 const h=await bootstrap({cwd:root,env:{...process.env,HOME:root,TALOS_CONFIG_DIR:join(root,'config'),TALOS_NO_GLOBAL_CONFIG:'1',TALOS_MODELS_DEV:'0',TALOS_WORKSPACE_SESSIONS:'0',TALOS_COMPUTER_USE:'0',TALOS_CTX_LEARN:'0',TALOS_AUTO_TITLE:'0'}});
 t.after(()=>{life.abort();h.dispose();rmSync(root,{recursive:true,force:true});});let captured:CompletionRequest|undefined,calls=0;
 h.providers.register({id:'fixture',models:['gpt-fixture'],complete:async req=>{if(++calls===1)return parse([{type:'response.output_item.done',output_index:0,item:reasoning},{type:'response.completed',response:{status:'completed',output:[reasoning]}}],req);captured=req;return parse(events(),req);}});h.setModel('fixture/gpt-fixture');
 await runTurn(h.deps(async()=>true),'Give a short answer',()=>{},life.signal);
 const loaded=Session.load(h.config.sessionDir,h.session.id),saved=loaded.history().find(row=>row.nativeContent?.format==='responses'&&row.nativeContent.blocks.some(block=>block.type==='message'));
 assert.equal(calls,2);assert.ok(loaded.history().some(row=>row.role==='assistant'&&row.nativeContent&&row.content.length===0));
 assert.ok(saved);assert.ok(captured);assert.deepEqual(saved.nativeContent?.blocks,[reasoning,message]);
 assert.ok(JSON.stringify(toResponsesInput({...captured,messages:[...captured.messages,saved]},'chatgpt')).includes('FINAL_CIPHER'));
 assert.ok(!JSON.stringify(saved.content).includes('FINAL_CIPHER'));
});


test('final done reasoning wins over an omitted completion cipher and no output may arrive after terminal',async()=>{
 const req=request();
 const turn=await parse(events().map(event=>event.type==='response.completed'?{...event,response:{status:'completed',output:[{...reasoning,encrypted_content:null},message]}}:event),req);
 assert.equal(turn.nativeContent?.blocks[0]?.encrypted_content,'FINAL_CIPHER');
 const late=await parse([...events(),{type:'response.output_item.done',output_index:2,item:call}]);assert.equal(late.stopReason,'error');assert.deepEqual(late.toolCalls,[]);assert.equal(late.nativeContent,undefined);
 const unknown={type:'future_item',id:'future',payload:{opaque:true}};
 const archived=await parse([...events().slice(0,-1),{type:'response.output_item.done',output_index:2,item:unknown},{type:'response.completed',response:{status:'completed',output:[reasoning,message,unknown]}}],req);
 assert.ok(archived.nativeContent);assert.deepEqual(archived.nativeContent.blocks[2],unknown);
 assert.ok(!JSON.stringify(toResponsesInput({...req,messages:[...req.messages,row(archived)]},'chatgpt')).includes('FINAL_CIPHER'));
});


test('duplicate function-call completions fail instead of exposing duplicate executions',async()=>{
 const turn=await parse([...events(true).slice(0,-1),{type:'response.output_item.done',output_index:3,item:call},events(true).at(-1)!]);
 assert.equal(turn.stopReason,'error');assert.deepEqual(turn.toolCalls,[]);assert.equal(turn.nativeContent,undefined);
});
