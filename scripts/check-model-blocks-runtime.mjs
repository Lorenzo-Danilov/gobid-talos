import assert from 'node:assert/strict';
import {modelText} from '../dist/core/model-text-blocks.js';
import {OpenAICompatProvider} from '../dist/providers/openai-compat.js';
import {OpenAIOAuthProvider} from '../dist/providers/openai-oauth.js';
import {geminiRequestBody} from '../dist/providers/gemini-oauth.js';
import {claudePrompt} from '../dist/providers/anthropic.js';
const system=modelText([{text:'Rules',cache:true},{text:'Additional rules'}],16000);
const prompt=modelText([{text:'Static input',cache:true},{text:'Dynamic input'}],64000);
const req={system:system.text,cacheBlocks:{system:system.blocks,prompt:prompt.blocks},turnContext:'Only this turn',
 messages:[{role:'user',content:[{type:'text',text:prompt.text}]}],tools:[],model:'gpt-6.1-sol',maxTokens:20,signal:new AbortController().signal};
const fetch=globalThis.fetch,requests=[];
try{
 globalThis.fetch=async(url,init)=>{
  requests.push({url:String(url),body:JSON.parse(String(init?.body))});
  return new Response(String(url).includes('/responses')
   ?'data: {"type":"response.completed","response":{"status":"completed"}}\n\n'
   :'data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
 };
 const before=JSON.stringify(req);
 await new OpenAICompatProvider('openai','OpenAI','https://api.openai.com/v1','test').complete(req);
 const openai=requests.at(-1).body;
 assert.deepEqual(openai.messages[0].content[0].prompt_cache_breakpoint,{mode:'explicit'});
 assert.equal(openai.messages.at(-2).content.length,2);assert.equal(typeof openai.messages.at(-1).content,'string');
 await new OpenAICompatProvider('router','OpenRouter','https://openrouter.ai/api/v1','test').complete({...req,model:'anthropic/claude-fable-5.2'});
 assert.deepEqual(requests.at(-1).body.messages.at(-2).content[0].cache_control,{type:'ephemeral'});
 await new OpenAIOAuthProvider({accessToken:'test',refreshToken:'',expiresAt:0},{}).complete(req);
 const responses=requests.at(-1).body;assert.equal(responses.instructions,system.text);
 assert.equal(responses.input.find(item=>item.role==='user').content.length,2);
 assert.match(responses.input.at(-1).content[0].text,/Only this turn/);
 const gemini=geminiRequestBody({...req,model:'gemini-3-pro'},'fixture');assert.equal(gemini.request.contents[0].parts.length,2);
 assert.equal(gemini.request.systemInstruction.parts.length,3);
 const claude=claudePrompt({...req,model:'claude-fable-5-2'});
 assert.equal(claude.messages.at(-1).role,'system');assert.equal(claude.system[0].cache_control.type,'ephemeral');
 assert.equal(JSON.stringify(req),before);assert.equal(requests.length,3);
 console.log('Native provider block projection, wire payloads, cache fields and transient context: OK (mock transport)');
}finally{globalThis.fetch=fetch;}
