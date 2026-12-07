import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync,writeFileSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ToolRegistry } from '../src/tools/registry.js';
import { registerModServices } from '../src/tools/mod-services.js';
import { ProviderRegistry } from '../src/providers/registry.js';
import { buildConfig } from '../src/core/config.js';
import { invokeToolCall } from '../src/core/tool-executor.js';
import { permissionDecision,normalizePermissionRules } from '../src/core/permission-rules.js';
import type { CompletionRequest } from '../src/core/types.js';
import { readSessionUsage } from '../src/core/session-usage.js';
import type { Message } from '../src/core/types.js';

test('model fork preserves native exchanges, stays read-only and rejects a changed consent snapshot',async t=>{
 const cwd=mkdtempSync(join(tmpdir(),'mod-fork-protocol-'));t.after(()=>rmSync(cwd,{recursive:true,force:true}));
 const providers=new ProviderRegistry(),tools=new ToolRegistry();let calls=0;let observed:CompletionRequest|undefined;
 providers.register({id:'fixture',models:['tiny'],complete:async request=>{calls++;observed=request;return{text:'Summary',toolCalls:[],stopReason:'end'}}});
 const config=buildConfig({cwd,model:'fixture/tiny',env:{TALOS_NO_GLOBAL_CONFIG:'1'}});registerModServices(tools,()=>providers,()=>config);
 const history:Message[]=[{role:'user',content:[{type:'text',text:'Request'}]},
  {role:'assistant',content:[{type:'tool_call',id:'read',name:'read_file',input:{path:'file'}}]},
  {role:'tool',content:[{type:'tool_result',callId:'read',output:'Data',isError:false}]},
  {role:'assistant',content:[{type:'tool_call',id:'fork',name:'model_complete',input:{prompt:'Summary'}}]}];
 const modelContext={model:'fixture/tiny',system:'Original system',turnContext:'Current authoritative turn context',messages:history};
 const ctx={cwd,tools,modelContext,sessionId:'fork-session',signal:new AbortController().signal,confirm:async()=>true};
 const before=JSON.stringify(history);
 const result=await tools.get('model_complete')!.handler({prompt:'Summarize',fork:true},ctx);
 assert.equal(JSON.parse(String(result)).isAnswered,true);assert.equal(calls,1);
 assert.deepEqual(observed?.messages.slice(0,-1),history.slice(0,3));assert.deepEqual(observed?.tools,[]);
 assert.equal(observed?.turnContext,modelContext.turnContext);
 assert.equal(JSON.stringify(history),before);
 await assert.rejects(tools.get('model_complete')!.handler({prompt:'Summarize',fork:true},{...ctx,confirm:async()=>{modelContext.system='Changed during consent';return true}}),/cambiato durante/);
 assert.equal(calls,1);
});

test('mod services obey file read rules and confinement, and model calls require consent with usage recorded',async t=>{
 const cwd=mkdtempSync(join(tmpdir(),'mod-services-'));t.after(()=>rmSync(cwd,{recursive:true,force:true}));
 const providers=new ProviderRegistry(),tools=new ToolRegistry();let calls=0;let request:CompletionRequest|undefined;
 providers.register({id:'fixture',models:['tiny'],complete:async(req)=>{calls++;request=req;return{text:'answer',toolCalls:[],stopReason:'end',usage:{inputTokens:3,outputTokens:2}}}});
 const config=buildConfig({cwd,model:'fixture/tiny',env:{TALOS_NO_GLOBAL_CONFIG:'1'}});
 registerModServices(tools,()=>providers,()=>config);writeFileSync(join(cwd,'hello'),'text');
 const ctx={cwd,tools,fsRoots:[],sessionId:'mod-services-session',signal:new AbortController().signal,confirm:async()=>false};
 const invoke=(name:string,input:Record<string,unknown>,extra={})=>invokeToolCall({type:'tool_call',name,input,id:name},{...ctx,...extra});
 const info=await invoke('file_stat',{path:'hello'});assert.equal(info.isError,false);assert.equal(JSON.parse(info.output).size,4);
 assert.equal((await invoke('file_stat',{path:'../outside'})).isError,true);
 const denied=await invoke('file_stat',{path:'hello'},{permissionDecision:(call:Parameters<typeof permissionDecision>[1])=>permissionDecision(normalizePermissionRules({deny:['Read']}),call,cwd,{})});assert.equal(denied.isError,true);
 assert.equal((await invoke('model_complete',{prompt:'Question'})).isError,true);assert.equal(calls,0);
 assert.equal((await invoke('model_complete',{prompt:'Question',max_tokens:9000},{confirm:async()=>true})).isError,true);assert.equal(calls,0);
 const completed=await invoke('model_complete',{prompt:'Question',max_tokens:10},{confirm:async()=>true});assert.equal(completed.isError,false,completed.output);assert.equal(calls,1);
 assert.equal(JSON.parse(completed.output).text,'answer');assert.deepEqual(request?.tools,[]);assert.equal(request?.maxTokens,10);
 assert.equal(readSessionUsage(config.sessionDir,ctx.sessionId).records.length,1);
 const history=[{role:'user' as const,content:[{type:'text' as const,text:'Earlier request'}]}];
 const forked=await invoke('model_complete',{prompt:'Summarize',fork:true},{confirm:async()=>true,modelContext:{model:'fixture/tiny',system:'Project context',messages:history}});
 assert.equal(JSON.parse(forked.output).isAnswered,true);assert.equal(request?.system,'Project context');assert.equal(request?.messages.length,2);assert.equal(request?.messages[0]?.content[0]?.type,'text');
 assert.deepEqual(history,[{role:'user',content:[{type:'text',text:'Earlier request'}]}]);
 const cached=await invoke('model_complete',{prompt:[{text:'Static',cache:true},{text:'Question'}],system:[{text:'System',cache:true}]},{confirm:async()=>true});
 assert.equal(cached.isError,false,cached.output);
 assert.deepEqual(request?.cacheBlocks,{system:[{text:'System',cache:true}],prompt:[{text:'Static',cache:true},{text:'Question'}]});
 const beforeInvalid=calls;
 assert.equal((await invoke('model_complete',{prompt:Array.from({length:5},()=>({text:'x',cache:true}))},{confirm:async()=>true})).isError,true);
 assert.equal(calls,beforeInvalid);
});

test('the real extension context routes out-of-turn UI calls through hooks and the ordinary file confirmation',async t=>{
 const { bootstrap }=await import('../src/core/bootstrap.js');
 const cwd=mkdtempSync(join(tmpdir(),'mod-ui-gate-'));t.after(()=>rmSync(cwd,{recursive:true,force:true}));
 const h=await bootstrap({cwd,env:{...process.env,HOME:cwd,TALOS_CONFIG_DIR:join(cwd,'config'),TALOS_NO_GLOBAL_CONFIG:'1',TALOS_DEFAULT_TRUST:'deny',TALOS_WORKSPACE_SESSIONS:'0',TALOS_COMPUTER_USE:'0',TALOS_MODELS_DEV:'0'}});t.after(()=>h.dispose?.());
 let approve=false,block=true;
 h.host.bind({ui:{confirm:async()=>approve,input:async()=>null,select:async()=>null,notify(){},setStatus(){},setWidget(){}}});
 h.host.publicApi().on('tool_call',()=>block?{block:true,reason:'blocked by hook'}:undefined);
 await h.host.setBundle('ui-caller',api=>{api.registerCommand('ui-write',{description:'Fixture',handler:async(_args,ctx)=>{
   const result=await invokeToolCall({type:'tool_call',id:'write',name:'write_file',input:{path:'from-ui',content:'data'}},ctx.createToolContext!(new AbortController().signal));return JSON.stringify(result);
 }});});
 const execute=async()=>JSON.parse((await h.host.commands.get('ui-write')!.run('',h.host.publicApi()))!);
 approve=true;assert.equal((await execute()).isError,true);
 block=false;approve=false;assert.equal((await execute()).isError,true);
 approve=true;const passed=await execute();assert.equal(passed.isError,false,passed.output);
 const { readFileSync }=await import('node:fs');assert.equal(readFileSync(join(cwd,'from-ui'),'utf8'),'data');
});

test('model_complete reloads published models like /model before rejecting an unknown name',async t=>{
 const cwd=mkdtempSync(join(tmpdir(),'mod-services-'));t.after(()=>rmSync(cwd,{recursive:true,force:true}));
 const providers=new ProviderRegistry(),tools=new ToolRegistry();let published=['claude-opus-5-5'];let lists=0;let used:string|undefined;
 providers.register({id:'live',models:['claude-opus-5-5'],listModels:async()=>{lists++;return published.map(id=>({id}));},
  complete:async(req)=>{used=req.model;return{text:'ok',toolCalls:[],stopReason:'end',usage:{inputTokens:1,outputTokens:1}}}} as Parameters<ProviderRegistry['register']>[0]);
 const config=buildConfig({cwd,model:'live/claude-opus-5-5',env:{TALOS_NO_GLOBAL_CONFIG:'1'}});registerModServices(tools,()=>providers,()=>config);
 const invoke=(input:Record<string,unknown>)=>invokeToolCall({type:'tool_call',name:'model_complete',input,id:'mc'},{cwd,tools,fsRoots:[],sessionId:'live-session',signal:new AbortController().signal,confirm:async()=>true});
 assert.equal((await invoke({prompt:'Q',model:'fable-5.2'})).isError,true);assert.equal(lists,1);
 published=['claude-opus-5-5','claude-fable-5-2'];
 const done=await invoke({prompt:'Q',model:'fable-5.2',effort:'low'});assert.equal(done.isError,false,done.output);assert.equal(used,'claude-fable-5-2');
});

test('model_complete continues a reply cut by max_tokens and pages the full text instead of truncating it',async t=>{
 const cwd=mkdtempSync(join(tmpdir(),'mod-services-'));t.after(()=>rmSync(cwd,{recursive:true,force:true}));
 const providers=new ProviderRegistry(),tools=new ToolRegistry();const seen:CompletionRequest[]=[];
 const chunks=['A'.repeat(6000),'B'.repeat(6000),'C'.repeat(10)];
 providers.register({id:'fixture',models:['tiny'],complete:async(req)=>{seen.push(req);const i=seen.length-1;return{text:chunks[i]!,toolCalls:[],stopReason:i<2?'max_tokens':'end',usage:{inputTokens:10,outputTokens:5}}}});
 const config=buildConfig({cwd,model:'fixture/tiny',env:{TALOS_NO_GLOBAL_CONFIG:'1'}});registerModServices(tools,()=>providers,()=>config);
 const ctx={cwd,tools,fsRoots:[],sessionId:'paging-session',signal:new AbortController().signal,confirm:async()=>true};
 const invoke=(input:Record<string,unknown>)=>invokeToolCall({type:'tool_call',name:'model_complete',input,id:'mc'},ctx);
 const paged=await invoke({prompt:'Long answer'});assert.equal(paged.isError,false,paged.output);
 const out=JSON.parse(paged.output);
 assert.equal(seen.length,3);assert.equal(out.truncated,false);assert.equal(out.continuations,2);assert.equal(out.paged,true);assert.equal(out.chars,12010);
 assert.equal(out.usage.outputTokens,15);assert.match(out.text,/output_page id="(?:pg|tr)[\w-]*" page=2/);
 assert.equal(seen[1]!.messages.at(-2)!.role,'assistant');assert.equal(seen[1]!.messages.length,3);
 const page2=await invokeToolCall({type:'tool_call',name:'output_page',input:{id:out.text.match(/output_page id="([^"]+)"/)[1],page:2},id:'op'},ctx);
 seen.length=0;const raw=JSON.parse((await invoke({prompt:'Long answer',paginate:false})).output);
 assert.equal(raw.text,chunks.join(''));assert.equal(raw.paged,undefined);void page2;
});
