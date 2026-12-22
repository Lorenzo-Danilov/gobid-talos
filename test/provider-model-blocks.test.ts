import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {modelText,explicitModelBlocks} from '../src/core/model-text-blocks.js';
import {compatModelBlocks} from '../src/providers/model-blocks.js';
import {OpenAICompatProvider} from '../src/providers/openai-compat.js';
import {OpenAIOAuthProvider} from '../src/providers/openai-oauth.js';
import {geminiRequestBody} from '../src/providers/gemini-oauth.js';
import {claudePrompt} from '../src/providers/anthropic.js';
import {ProviderRegistry} from '../src/providers/registry.js';
import {ToolRegistry} from '../src/tools/registry.js';
import {registerModServices} from '../src/tools/mod-services.js';
import {buildConfig} from '../src/core/config.js';
import type {CompletionRequest} from '../src/core/types.js';
const system=modelText([{text:'Stable rules',cache:true},{text:'More rules'}],16000);
const prompt=modelText([{text:'Stable input',cache:true},{text:'Changing question'}],64000);
function request(model='gpt-6.1-sol'):CompletionRequest{
 return {model,system:system.text,messages:[{role:'assistant',content:[{type:'text',text:'Earlier answer'}]},
  {role:'user',content:[{type:'text',text:prompt.text}]}],cacheBlocks:{system:system.blocks!,prompt:prompt.blocks!},
  tools:[],maxTokens:20,signal:new AbortController().signal};
}
const parts=(blocks:readonly {text:string}[])=>blocks.map(block=>({type:'text',text:block.text}));
function wire(req:CompletionRequest):unknown[]{return [{role:'system',content:req.system},{role:'assistant',content:'Earlier answer'},{role:'user',content:prompt.text}];}
test('compat projection preserves boundaries/history and selects only the endpoint-native cache fields',()=>{
 const req=request(),original=JSON.stringify(req),messages=wire(req),before=JSON.stringify(messages);
 const openai=compatModelBlocks(req,messages,'https://api.openai.com/v1') as any[];
 assert.deepEqual(openai[0].content,[{type:'text',text:'Stable rules',prompt_cache_breakpoint:{mode:'explicit'}},{type:'text',text:'More rules'}]);
 assert.deepEqual(openai[1],messages[1]);assert.equal(openai[2].content[1].text,'Changing question');
 assert.doesNotMatch(JSON.stringify(openai),/cache_control/);
 const older=compatModelBlocks({...req,model:'gpt-4.1'},messages,'https://api.openai.com/v1') as any[];
 assert.deepEqual(older[2].content,parts(prompt.blocks!));
 for(const model of ['anthropic/claude-fable-5.2','google/gemini-3-pro']){
  const router=compatModelBlocks({...req,model},messages,'https://openrouter.ai/api/v1') as any[];
  assert.deepEqual(router[2].content[0].cache_control,{type:'ephemeral'});assert.doesNotMatch(JSON.stringify(router),/prompt_cache_breakpoint/);
 }
 const routerOpenai=compatModelBlocks({...req,model:'openai/gpt-6.1-sol'},messages,'https://openrouter.ai/api/v1') as any[];
 assert.deepEqual(routerOpenai[2].content[0].prompt_cache_breakpoint,{mode:'explicit'});
 const google=compatModelBlocks(req,messages,'https://generativelanguage.googleapis.com/v1beta/openai') as any[];
 assert.deepEqual(google[0].content,parts(system.blocks!));assert.doesNotMatch(JSON.stringify(google),/cache_control|prompt_cache_breakpoint/);
 assert.equal(JSON.stringify(req),original);assert.equal(JSON.stringify(messages),before);
});
test('unknown endpoints retain compatible text and lookalike hostnames never receive privileged cache fields',()=>{
 const req=request(),messages=wire(req);
 for(const host of ['https://enterprise.example/v1','http://localhost:1234/v1','https://api.openai.com.other.example/v1','https://openrouter.ai.other.example/api/v1'])
  assert.equal(compatModelBlocks(req,messages,host),messages);
 assert.equal(compatModelBlocks({...req,cacheBlocks:undefined},messages,'https://api.openai.com/v1'),messages);
});
test('known Chat endpoints place transient system context after every explicit cache breakpoint',()=>{
 const req={...request(),turnContext:'Changing turn context'},messages=wire(req);
 const context={role:'system',content:'[TALOS_LIVE_TURN_CONTEXT]\nChanging turn context\n[/TALOS_LIVE_TURN_CONTEXT]'};
 messages.splice(1,0,context);const before=JSON.stringify(messages);
 const projected=compatModelBlocks(req,messages,'https://api.openai.com/v1') as any[];
 assert.deepEqual(projected.at(-1),context);assert.equal(projected.at(-2).role,'user');
 assert.deepEqual(projected.at(-2).content[0].prompt_cache_breakpoint,{mode:'explicit'});
 assert.equal(JSON.stringify(messages),before);
});
test('alternate blocks must match authoritative system and final user input before any projection',()=>{
 const req=request();
 assert.throws(()=>explicitModelBlocks({...req,system:'Different system'}),/allineati/);
 assert.throws(()=>explicitModelBlocks({...req,messages:[{role:'assistant',content:[{type:'text',text:prompt.text}]}]}),/allineati/);
 assert.throws(()=>explicitModelBlocks({...req,messages:[{role:'user',content:[{type:'text',text:'Different prompt'}]}]}),/allineati/);
 assert.throws(()=>compatModelBlocks({...req,cacheBlocks:{system:[],prompt:Array.from({length:5},()=>({text:'x',cache:true}))}},wire(req),'https://enterprise.example/v1'),/quattro/);
});
test('Gemini projects text parts and keeps ephemeral context authoritative without foreign cache parameters',()=>{
 const req={...request('gemini-3-pro'),turnContext:'Only this turn'},before=JSON.stringify(req);
 const body=geminiRequestBody(req,'project') as any;
 assert.deepEqual(body.request.contents[1].parts,prompt.blocks!.map(block=>({text:block.text})));
 assert.deepEqual(body.request.systemInstruction.parts.slice(0,2),system.blocks!.map(block=>({text:block.text})));
 assert.match(body.request.systemInstruction.parts[2].text,/Only this turn/);
 assert.doesNotMatch(JSON.stringify(body.request.contents),/Only this turn/);
 assert.doesNotMatch(JSON.stringify(body),/cache_control|prompt_cache_breakpoint/);assert.equal(JSON.stringify(req),before);
});
test('Anthropic explicit blocks retain transient context after the cached prefix in both model protocols',()=>{
 for(const model of ['claude-fable-5-2','claude-sonnet-4-6']){
  const req={...request(model),turnContext:'Only this turn'},before=JSON.stringify(req),body=claudePrompt(req) as any;
  const cached=JSON.stringify(body.system.filter((block:any)=>block.cache_control));assert.doesNotMatch(cached,/Only this turn/);
  assert.match(JSON.stringify(body),/Only this turn/);
  assert.equal(body.messages.findLast((message:any)=>message.role==='user').content[1].text,'Changing question');assert.equal(JSON.stringify(req),before);
  if(model==='claude-fable-5-2')assert.equal(body.messages.at(-1).role,'system');
  else assert.match(body.system.at(-1).text,/Only this turn/);
 }
});
test('native complete service sends real structured Chat payloads without modifying caller blocks',async t=>{
 const root=mkdtempSync(join(tmpdir(),'model-blocks-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const fetch=globalThis.fetch,bodies:any[]=[];t.after(()=>{globalThis.fetch=fetch;});
 globalThis.fetch=async(_url,init)=>{bodies.push(JSON.parse(String(init?.body)));return new Response('data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');};
 const providers=new ProviderRegistry(),tools=new ToolRegistry();providers.register(new OpenAICompatProvider('fixture','Fixture','https://api.openai.com/v1','test',['gpt-6.1-sol']));
 const config=buildConfig({cwd:root,model:'fixture/gpt-6.1-sol',env:{TALOS_NO_GLOBAL_CONFIG:'1'}});registerModServices(tools,()=>providers,()=>config);
 const input={system:system.blocks,prompt:prompt.blocks},before=JSON.stringify(input);
 const result=await tools.get('model_complete')!.handler(input,{cwd:root,tools,sessionId:'blocks',signal:new AbortController().signal,confirm:async()=>true});
 assert.equal(JSON.parse(String(result)).isAnswered,true);assert.equal(bodies.length,1);
 assert.equal(bodies[0].messages[0].content.length,2);assert.equal(bodies[0].messages[1].content.length,2);
 assert.deepEqual(bodies[0].messages[1].content[0].prompt_cache_breakpoint,{mode:'explicit'});assert.equal(JSON.stringify(input),before);
});
test('ChatGPT Responses retains prompt parts and its native system instructions without API-key cache fields',async t=>{
 const fetch=globalThis.fetch,bodies:any[]=[];t.after(()=>{globalThis.fetch=fetch;});
 globalThis.fetch=async(_url,init)=>{bodies.push(JSON.parse(String(init?.body)));return new Response('data: {"type":"response.completed","response":{"status":"completed"}}\n\n');};
 const provider=new OpenAIOAuthProvider({accessToken:'test',refreshToken:'',expiresAt:0},{}),req=request(),before=JSON.stringify(req);
 const result=await provider.complete(req);assert.equal(result.stopReason,'end');
 assert.equal(bodies[0].instructions,system.text);
 assert.deepEqual(bodies[0].input.at(-1).content,prompt.blocks!.map(block=>({type:'input_text',text:block.text})));
 assert.doesNotMatch(JSON.stringify(bodies[0]),/cache_control|prompt_cache_breakpoint/);assert.equal(JSON.stringify(req),before);
});
