import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OpenAIOAuthProvider } from '../src/providers/openai-oauth.js';

test('OAuth preserves stable instructions/history, routes cache per session, and reports cached usage', async () => {
 const original=globalThis.fetch;
 const bodies: any[]=[];
 globalThis.fetch=(async (_url,init) => {
  bodies.push(JSON.parse(String(init?.body)));
  return new Response('data: {"type":"response.completed","response":{"status":"completed","usage":{"input_tokens":1500,"input_tokens_details":{"cached_tokens":1200},"output_tokens":20}}}\n\n');
 }) as typeof fetch;
 try {
  const provider=new OpenAIOAuthProvider({accessToken:'test',refreshToken:'',expiresAt:0},{});
  const messages=[{role:'user' as const,content:[{type:'text' as const,text:'old'}]}, {role:'assistant' as const,content:[{type:'text' as const,text:'answer'}]}, {role:'user' as const,content:[{type:'text' as const,text:'current'}]}];
  for(const [sessionId,turnContext] of [['a','frame1'],['a','frame2'],['b','frame2']]){
   const result=await provider.complete({model:'gpt-6-astra',system:'stable',sessionId,turnContext,messages,tools:[],maxTokens:64,signal:new AbortController().signal});
   assert.deepEqual(result.usage,{inputTokens:300,outputTokens:20,cacheReadTokens:1200});
  }
  assert.equal(bodies[0].instructions,'stable');
  assert.equal(bodies[1].instructions,'stable');
  assert.deepEqual(bodies[0].input.slice(0,3),bodies[1].input.slice(0,3));
  assert.equal(bodies[0].input[3].role,'developer');
  assert.match(bodies[1].input[3].content[0].text,/frame2/);
  assert.equal(bodies[0].input[2].content[0].text,'current');
  assert.equal(bodies[0].prompt_cache_key,bodies[1].prompt_cache_key);
  assert.notEqual(bodies[1].prompt_cache_key,bodies[2].prompt_cache_key);
  assert.equal(JSON.stringify(messages).includes('frame'),false);
  await provider.complete({model:'gpt-6-astra',system:'stable',turnContext:'no-user',messages:[],tools:[],maxTokens:64,signal:new AbortController().signal});
  assert.equal(bodies[3].input[0].role,'developer');
  assert.equal('prompt_cache_key' in bodies[3],false);
 } finally {globalThis.fetch=original;}
});
