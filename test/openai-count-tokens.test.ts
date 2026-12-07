import {test} from 'node:test';
import assert from 'node:assert/strict';
import {OpenAICompatProvider} from '../src/providers/openai-compat.js';
import {ProviderRegistry} from '../src/providers/registry.js';
import {modSessionCount} from '../src/tools/mod-session-count.js';
import type {TokenCountRequest,ToolContext} from '../src/core/types.js';
const provider=(url='https://api.openai.com/v1')=>new OpenAICompatProvider('openai','OpenAI',url,['','PRIVATE_FIXTURE'],['fixture']);
const request=():TokenCountRequest=>({model:'fixture',system:'Instructions',turnContext:'Ephemeral',tools:[{name:'demo',description:'Tool',inputSchema:{type:'object',properties:{}}}],
 messages:[{role:'user',content:[{type:'text',text:'Question'}]},{role:'assistant',content:[{type:'tool_call',id:'call-1',name:'demo',input:{}}]},
 {role:'tool',content:[{type:'tool_result',callId:'call-1',output:'Observed',isError:false}]}],signal:new AbortController().signal});

test('OpenAI counting uses the official endpoint with instructions, tools and Responses history without generating',async t=>{
 const original=globalThis.fetch;t.after(()=>{globalThis.fetch=original;});let calls=0;
 globalThis.fetch=async(url,init)=>{calls++;assert.equal(String(url),'https://api.openai.com/v1/responses/input_tokens');
  assert.equal(init?.redirect,'error');assert.equal(new Headers(init?.headers).get('authorization'),'Bearer PRIVATE_FIXTURE');
  const body=JSON.parse(String(init?.body));assert.equal(body.instructions,'Instructions');assert.equal(body.tools[0].name,'demo');
  assert.ok(body.input.some((item:any)=>item.type==='function_call'&&item.call_id==='call-1'));
  assert.ok(body.input.some((item:any)=>item.type==='function_call_output'&&item.output==='Observed'));
  assert.ok(JSON.stringify(body.input).includes('Ephemeral'));assert.equal(body.stream,undefined);assert.equal(body.previous_response_id,undefined);
  return Response.json({object:'response.input_tokens',input_tokens:42});};
 assert.equal(await provider().countTokens!(request()),42);assert.equal(calls,1);
 for(const url of ['http://api.openai.com/v1','https://api.openai.com.evil/v1','https://api.openai.com/v1?x=1','https://user@api.openai.com/v1','https://openrouter.ai/api/v1','http://localhost:1234/v1','https://api.openai.com/custom'])assert.equal(provider(url).countTokens,undefined,url);
});

test('OpenAI count responses, errors, sizes and abort are validated without exposing response bodies',async t=>{
 const original=globalThis.fetch;t.after(()=>{globalThis.fetch=original;});
 for(const response of [Response.json({input_tokens:1}),Response.json({object:'response.input_tokens',input_tokens:-1}),Response.json({object:'response.input_tokens',input_tokens:1.5}),new Response('bad JSON'),new Response('x'.repeat(20000)),new Response('PRIVATE_RESPONSE',{status:401})]){
  globalThis.fetch=async()=>response;await assert.rejects(provider().countTokens!(request()),error=>!String(error).includes('PRIVATE_RESPONSE'));
 }
 let calls=0;globalThis.fetch=async()=>{calls++;return Response.json({object:'response.input_tokens',input_tokens:0});};
 const abort=new AbortController();abort.abort();await assert.rejects(provider().countTokens!({...request(),signal:abort.signal}));assert.equal(calls,0);
 assert.equal(await provider().countTokens!(request()),0);
});

test('full session counting uses OpenAI only after consent and preserves native request batching',async t=>{
 const original=globalThis.fetch;t.after(()=>{globalThis.fetch=original;});let calls=0;
 globalThis.fetch=async()=>{calls++;return Response.json({object:'response.input_tokens',input_tokens:12});};
 const providers=new ProviderRegistry();providers.register(provider());const modelContext={model:'openai/fixture',system:'Instructions',messages:request().messages};
 let confirmation='';const ctx:ToolContext={cwd:process.cwd(),sessionId:'count-fixture',signal:new AbortController().signal,modelContext,confirm:async()=>false};
 const tool=modSessionCount(()=>providers,()=>modelContext.model);await assert.rejects(tool.handler({},ctx),/non autorizzato/);assert.equal(calls,0);
 const result=JSON.parse(String(await tool.handler({}, {...ctx,confirm:async(_action,detail)=>{confirmation=detail;return true;}})));assert.equal(calls,4);assert.equal(result.breakdown.measurement.kind,'provider');assert.equal(result.breakdown.measurement.format,'responses');assert.match(confirmation,/Formato conteggiato: responses/);
});
