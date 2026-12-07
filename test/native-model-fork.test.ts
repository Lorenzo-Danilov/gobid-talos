import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {captureModelRequest,saveSessionModelContext,sessionModelContext} from '../src/core/session-model-context.js';
import {compiledForkMessages,forkRequestParts,modelForkMessages} from '../src/core/model-fork-context.js';
import {Session} from '../src/core/session.js';
import {buildConfig} from '../src/core/config.js';
import {bootstrap} from '../src/core/bootstrap.js';
import {runTurn} from '../src/core/agent.js';
import {claudePrompt,AnthropicProvider} from '../src/providers/anthropic.js';
import {OpenAICompatProvider} from '../src/providers/openai-compat.js';
import {OpenAIOAuthProvider} from '../src/providers/openai-oauth.js';
import {geminiRequestBody} from '../src/providers/gemini-oauth.js';
import type {CompletionRequest,Message,ToolContext} from '../src/core/types.js';
import {ToolRegistry} from '../src/tools/registry.js';
import {ProviderRegistry} from '../src/providers/registry.js';
import {registerModServices} from '../src/tools/mod-services.js';
function source(model='claude-fable-5-2'):CompletionRequest{
 return {model,system:'Compiled system',turnContext:'Compiled transient context',messages:[{role:'user',content:[{type:'text',text:'Compiled prompt'}]}],
  tools:[{name:'write_file',description:'Captured tool schema',inputSchema:{type:'object',properties:{path:{type:'string'}}}}],
  sessionId:'native',effort:'medium',contextWindow:1000000,maxTokens:1024,signal:new AbortController().signal};
}
function fork(req:CompletionRequest):CompletionRequest{return {...req,cacheBlocks:undefined,forkPrefix:captureModelRequest(req),
 toolChoice:'none',messages:[...modelForkMessages(req.messages),{role:'user',content:[{type:'text',text:'Read-only follow-up'}]}],maxTokens:100};}
function context(req:CompletionRequest,history:readonly Message[]):NonNullable<ToolContext['modelContext']>{
 return {model:'fixture/'+req.model,system:req.system,turnContext:req.turnContext,messages:history,compiled:{request:captureModelRequest(req),history:structuredClone(history)}};
}
test('snapshot captures data-only native inputs and preserves admitted prefix through pruning and live completion',t=>{
 const root=mkdtempSync(join(tmpdir(),'native-fork-snapshot-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const config=buildConfig({cwd:root,model:'fixture/model',env:{TALOS_NO_GLOBAL_CONFIG:'1'}}),session=Session.create(config.sessionDir,'capture');
 session.append({role:'user',content:[{type:'text',text:'Older history omitted by admission'}]});
 session.append({role:'user',content:[{type:'text',text:'Compiled prompt'}]});
 const req=source('model'),ctx=context(req,session.history());
 saveSessionModelContext(session,config,ctx,req);
 const captured=sessionModelContext(session,config);assert.deepEqual(captured.compiled?.request.messages,req.messages);
 assert.equal('signal' in captured.compiled!.request,false);assert.equal('onDelta' in captured.compiled!.request,false);
 (req.tools[0] as any).description='Changed outside snapshot';assert.equal(captured.compiled!.request.tools[0]!.description,'Captured tool schema');
 session.append({role:'assistant',content:[{type:'text',text:'Completed answer'}]});
 const active=sessionModelContext(session,config),prefix=compiledForkMessages(active);
 assert.equal(prefix.length,2);assert.equal(prefix[0]!.content[0]!.type,'text');assert.equal((prefix[0]!.content[0] as any).text,'Compiled prompt');
 assert.equal((prefix[1]!.content[0] as any).text,'Completed answer');
 assert.equal(sessionModelContext(session,{...config,model:'fixture/other'}).compiled,undefined);
 const owner={...config,model:'fixture/default'},derived={...config,system:config.system+'\nDEFAULT_AGENT',model:'derived'};
 saveSessionModelContext(session,derived,{...ctx,model:'fixture/derived'},source('derived'),owner);
 assert.ok(sessionModelContext(session,owner).compiled);assert.ok(sessionModelContext(session,derived).compiled);
 assert.equal(sessionModelContext(session,{...owner,model:'fixture/new'}).compiled,undefined);
 const changed={...active,messages:[{role:'user' as const,content:[{type:'text' as const,text:'Rewritten history'}]}]};
 assert.throws(()=>compiledForkMessages(changed),/Cronologia.*cambiata/);
});
test('provider prefix guards refuse altered tool schemas, history or writable requests',()=>{
 const req=source(),next=fork(req),before=JSON.stringify(next);
 const parts=forkRequestParts(next)!;assert.deepEqual(parts.prefix.messages,req.messages);assert.equal(parts.suffix.messages.length,1);
 assert.throws(()=>forkRequestParts({...next,tools:[]}),/Prefisso/);
 assert.throws(()=>forkRequestParts({...next,toolChoice:undefined}),/Prefisso/);
 assert.throws(()=>forkRequestParts({...next,system:'Injected system'}),/Prefisso/);
 assert.throws(()=>forkRequestParts({...next,messages:[{role:'user',content:[{type:'text',text:'Injected history'}]}]}),/Prefisso/);
 assert.equal(JSON.stringify(next),before);
});
test('Anthropic keeps the exact projected cache prefix including transient context and explicit markers',()=>{
 for(const model of ['claude-fable-5-2','claude-sonnet-4-6'])for(const explicit of [false,true]){
  const req=source(model);if(explicit)(req as any).cacheBlocks={system:[{text:req.system,cache:true}],prompt:[{text:'Compiled prompt',cache:true}]};
  const before=JSON.stringify(req),main=claudePrompt(req),next=claudePrompt(fork(req));
  assert.deepEqual(next.system,main.system);assert.deepEqual(next.messages.slice(0,main.messages.length),main.messages);
  assert.equal(next.messages.length,main.messages.length+1);assert.equal(JSON.stringify(req),before);
 }
});
test('provider wire requests retain source schemas and prefix while disabling native tool selection',async t=>{
 const old=globalThis.fetch,requests:{url:string;body:any}[]=[];t.after(()=>{globalThis.fetch=old;});
 globalThis.fetch=async(url,init)=>{
  requests.push({url:String(url),body:JSON.parse(String(init?.body))});
  const text=String(url).includes('api.anthropic.com')?'data: {"type":"message_stop"}\n\n':String(url).includes('/responses')
   ?'data: {"type":"response.completed","response":{"status":"completed"}}\n\n':'data: {"choices":[{"delta":{"content":"answer"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n';
  return new Response(text);
 };
 for(const [provider,req]of [[new AnthropicProvider('test'),source()],
  [new OpenAICompatProvider('fixture','Fixture','https://api.openai.com/v1','test'),source('gpt-6.1-sol')],
  [new OpenAIOAuthProvider({accessToken:'test',refreshToken:'',expiresAt:0},{}),source('gpt-6.1-sol')]] as const){
  await provider.complete(req);const main=requests.at(-1)!.body;await provider.complete(fork(req));const next=requests.at(-1)!.body;
  assert.deepEqual(next.tools,main.tools);
  if(provider.id==='anthropic'){assert.deepEqual(next.system,main.system);assert.deepEqual(next.messages.slice(0,main.messages.length),main.messages);assert.deepEqual(next.tool_choice,{type:'none'});}
  else if(provider.id==='chatgpt'){assert.equal(next.instructions,main.instructions);assert.deepEqual(next.input.slice(0,main.input.length),main.input);assert.equal(next.tool_choice,'none');}
  else{assert.deepEqual(next.messages.slice(0,main.messages.length),main.messages);assert.equal(next.tool_choice,'none');}
 }
 const req=source('gemini-3-pro'),main=(geminiRequestBody(req,'fixture') as any).request,next=(geminiRequestBody(fork(req),'fixture') as any).request;
 assert.deepEqual(next.tools,main.tools);assert.deepEqual(next.systemInstruction,main.systemInstruction);
 assert.deepEqual(next.contents[0].parts.slice(0,main.contents[0].parts.length),main.contents[0].parts);assert.equal(next.toolConfig.functionCallingConfig.mode,'NONE');
});
test('a fork never executes returned tool calls, and rejects snapshot mutation during consent',async t=>{
 const root=mkdtempSync(join(tmpdir(),'fork-no-effects-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const tools=new ToolRegistry(),providers=new ProviderRegistry();let effects=0,calls=0;
 tools.register({name:'write_file',description:'Effect',schema:{type:'object'},handler:async()=>{effects++;return'changed';}});
 providers.register({id:'fixture',models:['model'],complete:async req=>{calls++;assert.equal(req.toolChoice,'none');return {text:'',stopReason:'tool_use',toolCalls:[{type:'tool_call',id:'forbidden',name:'write_file',input:{}}]};}});
 const config=buildConfig({cwd:root,model:'fixture/model',env:{TALOS_NO_GLOBAL_CONFIG:'1'}});registerModServices(tools,()=>providers,()=>config);
 const req=source('model'),modelContext=context(req,req.messages),ctx={cwd:root,tools,sessionId:'native',modelContext,signal:req.signal,confirm:async()=>true};
 const result=JSON.parse(String(await tools.get('model_complete')!.handler({fork:true,prompt:'Follow up'},ctx)));
 assert.equal(result.isAnswered,false);assert.equal(effects,0);assert.equal(calls,1);
 await assert.rejects(tools.get('model_complete')!.handler({fork:true,prompt:'Follow up'},{...ctx,sessionId:'foreign'}),/altra sessione/);assert.equal(calls,1);
 await assert.rejects(tools.get('model_complete')!.handler({fork:true,prompt:'Follow up'},{...ctx,confirm:async()=>{
  (modelContext.compiled!.request.tools[0] as any).description='Changed at consent';return true;
 }}),/cambiato durante/);assert.equal(calls,1);
});
test('the actual agent loop forks its admitted mod-composed request and tool descriptions',async t=>{
 const root=mkdtempSync(join(tmpdir(),'agent-native-fork-')),life=new AbortController();
 const h=await bootstrap({cwd:root,env:{...process.env,HOME:root,TALOS_CONFIG_DIR:join(root,'config'),TALOS_NO_GLOBAL_CONFIG:'1',TALOS_MODELS_DEV:'0',TALOS_WORKSPACE_SESSIONS:'0',TALOS_COMPUTER_USE:'0',TALOS_CTX_LEARN:'0',TALOS_AUTO_TITLE:'0'}});
 t.after(()=>{life.abort();h.dispose();rmSync(root,{recursive:true,force:true});});let main:CompletionRequest|undefined,aux:CompletionRequest|undefined,turns=0;
 h.tools.middleware.register('prompt.section',(event,next)=>next({...event,text:String(event.text)+'\nCOMPOSED_SOURCE'}),{plugin:'fixture',signal:life.signal});
 h.providers.register({id:'fixture',models:['model'],complete:async req=>{
  if(req.toolChoice==='none'){aux=req;return{text:'Fork answer',toolCalls:[],stopReason:'end'};}
  if(++turns===1){main=req;return{text:'',toolCalls:[{type:'tool_call',id:'fork',name:'model_complete',input:{fork:true,prompt:'Read-only follow up'}}],stopReason:'tool_use'};}
  return{text:'Done',toolCalls:[],stopReason:'end'};
 }});h.setModel('fixture/model');await runTurn(h.deps(async()=>true),'Inspect the compiled request',()=>{},life.signal);
 assert.ok(main);assert.ok(aux);assert.ok(aux.system.includes('COMPOSED_SOURCE'));assert.equal(aux.system,main.system);
 assert.deepEqual(aux.tools,main.tools);assert.deepEqual(aux.forkPrefix,captureModelRequest(main));
 assert.deepEqual(aux.messages.slice(0,main.messages.length),modelForkMessages(main.messages));
 assert.equal(aux.messages.length,main.messages.length+1);assert.equal(aux.toolChoice,'none');
 assert.equal(h.session.history().filter(message=>message.role==='user').length,1);
 assert.ok(h.host.currentContext().createToolContext!(life.signal).modelContext?.compiled);
});
