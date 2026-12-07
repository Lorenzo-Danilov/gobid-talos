import{test}from'node:test';import assert from'node:assert/strict';import{mkdtempSync,mkdirSync,writeFileSync,rmSync}from'node:fs';import{tmpdir}from'node:os';import{join}from'node:path';
import{modSessionCount}from'../src/tools/mod-session-count.js';import{ProviderRegistry}from'../src/providers/registry.js';import{ToolRegistry}from'../src/tools/registry.js';import{buildConfig}from'../src/core/config.js';import{modContextSummary}from'../src/plugins/mod-context-summary.js';import{validateModResult}from'../src/plugins/mod-results.js';import{AnthropicProvider}from'../src/providers/anthropic.js';import{AnthropicOAuthProvider}from'../src/providers/anthropic-oauth.js';import type{ToolContext,TokenCountRequest}from'../src/core/types.js';

test('full session usage counts actual captured context, files, agents and individual tool schemas without generating completions',async()=>{
 const providers=new ProviderRegistry(),tools=new ToolRegistry(),requests:TokenCountRequest[]=[];let completions=0,confirmed='';
 providers.register({id:'fixture',models:['model'],complete:async()=>{completions++;throw Error('must not generate');},countTokens:async req=>{requests.push(req);return 3+req.system.length+JSON.stringify(req.tools).length+req.messages.flatMap(m=>m.content).reduce((sum,p)=>sum+(p.type==='text'?p.text.length:0),0);}});
 tools.register({name:'mcp__demo__loaded',description:'Loaded tool',schema:{type:'object'},handler:async()=>''});
 tools.register({name:'mcp__demo__deferred',description:'Deferred tool',schema:{type:'object'},handler:async()=>''},true);
 const context={model:'fixture/model',system:'Loaded instructions',messages:[{role:'user' as const,content:[{type:'text' as const,text:'Question'}]}],window:1000,
 sources:{memoryFiles:[{path:'/loaded/AGENTS.md',type:'Project',text:'MEMORY'}],agents:[{agentType:'custom',source:'plugin',text:'AGENT'}]}};
 const ctx:ToolContext={cwd:process.cwd(),tools,sessionId:'fixture',signal:new AbortController().signal,modelContext:context,confirm:async(_action,detail)=>{confirmed=detail;return true;}};
 const result=JSON.parse(String(await modSessionCount(()=>providers,()=>context.model).handler({columns:60},ctx))).breakdown;
 assert.equal(completions,0);assert.equal(requests.length,8);assert.match(confirmed,/8 richieste/);assert.equal(result.measurement.kind,'provider');assert.equal(result.gridRows[0].length,5);
 assert.equal(result.memoryFiles[0].path,'/loaded/AGENTS.md');assert.equal(result.agents[0].agentType,'custom');assert.ok(result.mcpTools.every((row:{tokens:number})=>row.tokens>0));
 assert.equal(result.totalTokens,3+context.system.length+JSON.stringify(tools.defs()).length+'Question'.length);
 assert.doesNotThrow(()=>validateModResult('session.usage',{}, {context:{window:1000,tokens:10,breakdown:result},rateLimits:[]}));
});

test('full usage rejects provider/context changes during consent, denied calls and unsupported count APIs',async()=>{
 const providers=new ProviderRegistry();let calls=0,confirms=0;
 const native={id:'fixture',models:['model'],complete:async()=>({text:'',toolCalls:[],stopReason:'end' as const}),countTokens:async()=>{calls++;return 10;}};providers.register(native);
 const modelContext={model:'fixture/model',system:'Original',messages:[]};
 const ctx:ToolContext={cwd:process.cwd(),sessionId:'main',modelContext,signal:new AbortController().signal,confirm:async()=>false};const tool=modSessionCount(()=>providers,()=>modelContext.model);
 await assert.rejects(tool.handler({},ctx),/non autorizzato/);assert.equal(calls,0);
 await assert.rejects(tool.handler({}, {...ctx,confirm:async()=>{providers.register(native);return true;}}),/cambiati/);assert.equal(calls,0);
 await assert.rejects(tool.handler({}, {...ctx,confirm:async()=>{modelContext.system='Changed';return true;}}),/cambiati/);assert.equal(calls,0);
 providers.register({...native,countTokens:undefined});await assert.rejects(tool.handler({}, {...ctx,confirm:async()=>{confirms++;return true;}}),/non offre/);assert.equal(confirms,0);
});

test('summary attributes loaded instruction imports from memory without rereading modified files',t=>{
 const root=mkdtempSync(join(tmpdir(),'usage-files-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 writeFileSync(join(root,'AGENTS.md'),'Loaded parent @included.md');writeFileSync(join(root,'included.md'),'Loaded child');
 const config=buildConfig({cwd:root,env:{HOME:root,TALOS_CONFIG_DIR:join(root,'config'),TALOS_NO_GLOBAL_CONFIG:'1'}});writeFileSync(join(root,'included.md'),'DO NOT REREAD');
 assert.ok(config.contextSources?.memoryFiles.some(file=>file.path.endsWith('included.md')&&file.text==='Loaded child'));
 const summary=modContextSummary({modelContext:{model:'fixture/model',system:config.system,messages:[],sources:config.contextSources}}as unknown as ToolContext,1000,80);
 assert.equal(summary.memoryFiles.length,2);assert.equal(summary.measurement.kind,'estimate');assert.doesNotThrow(()=>validateModResult('session.usage',{}, {context:{window:1000,tokens:1,breakdown:summary},rateLimits:[]}));
});

test('Anthropic native count endpoints use host credentials, OAuth prefix and validated counts',async()=>{
 const original=globalThis.fetch,calls:{url:string;headers:Headers;body:any}[]=[];
 globalThis.fetch=(async(url,init)=>{calls.push({url:String(url),headers:new Headers(init?.headers),body:JSON.parse(String(init?.body))});return new Response('{"input_tokens":42}',{headers:{'content-type':'application/json'}});})as typeof fetch;
 try{
  const request={model:'claude-test',system:'Instructions',messages:[{role:'user' as const,content:[{type:'text' as const,text:'Question'}]}],tools:[],signal:new AbortController().signal};
  assert.equal(await new AnthropicProvider('PRIVATE_KEY').countTokens(request),42);
  assert.equal(await new AnthropicOAuthProvider({accessToken:'PRIVATE_BEARER',refreshToken:'',expiresAt:0},{}).countTokens(request),42);
  assert.ok(calls.every(call=>call.url.endsWith('/messages/count_tokens')&&!('max_tokens'in call.body)));
  assert.equal(calls[0].headers.get('x-api-key'),'PRIVATE_KEY');assert.equal(calls[1].headers.get('authorization'),'Bearer PRIVATE_BEARER');assert.match(calls[1].body.system[0].text,/official CLI/);
 }finally{globalThis.fetch=original;}
});

test('auxiliary and compaction usage do not replace the live conversation input count',async t=>{
 const {createModSession}=await import('../src/plugins/mod-session.js');const {Session}=await import('../src/core/session.js');const {saveSessionUsage}=await import('../src/core/session-usage.js');
 const root=mkdtempSync(join(tmpdir(),'usage-purposes-'));t.after(()=>rmSync(root,{recursive:true,force:true}));const session=Session.create(root);
 for(const [id,purpose,tokens]of [['context','context',20],['aux','auxiliary',999],['compact','compaction',888]]as const)saveSessionUsage(root,session.id,{id,sessionId:session.id,model:'fixture/model',providerId:'fixture',at:Date.now(),purpose,usage:{inputTokens:tokens,outputTokens:1,costUsd:1}});
 const api=createModSession({getContextUsage:()=>({window:1000,tokens:0})}as any,()=>({cwd:root,sessionId:session.id,sessionDir:root,signal:new AbortController().signal,confirm:async()=>true,modelContext:{model:'fixture/model',system:'',messages:[]}}),()=>session.id);
 assert.equal(api.usage().context.tokens,20);assert.equal(api.usage().cost.usd,3);
});

test('portable session.usage full reaches the native count service through provider wrappers',async t=>{
 const {bootstrap}=await import('../src/core/bootstrap.js'),{inspectPlugin}=await import('../src/plugins/manifest.js'),{loadPluginMods}=await import('../src/plugins/mods.js');
 const root=mkdtempSync(join(tmpdir(),'usage-portable-')),life=new AbortController();
 const h=await bootstrap({cwd:root,env:{...process.env,HOME:root,TALOS_CONFIG_DIR:join(root,'config'),TALOS_NO_GLOBAL_CONFIG:'1',TALOS_WORKSPACE_SESSIONS:'0',TALOS_MODELS_DEV:'0',TALOS_COMPUTER_USE:'0'}});
 t.after(()=>{life.abort();h.dispose();rmSync(root,{recursive:true,force:true});});let count=0;
 h.providers.register({id:'fixture',models:['model'],tokenCountFormat:'responses',complete:async()=>{throw Error('Do not generate');},countTokens:async()=>{count++;return 100;}});h.setModel('fixture/model');h.host.bind({ui:{...h.host.currentContext().ui,confirm:async()=>true}});
 mkdirSync(join(root,'.claude-plugin'));mkdirSync(join(root,'hooks'));writeFileSync(join(root,'.claude-plugin/plugin.json'),'{"name":"usage-caller"}');writeFileSync(join(root,'hooks/hooks.json'),'{"modules":["./register.mjs"]}');
 writeFileSync(join(root,'hooks/register.mjs'),`export function register(on){on('session.start',async($,e,next)=>{await $.command.register({name:'usage-count'});return next(e)});on('command.run',{command:'usage-count'},async($)=>({text:JSON.stringify(await $.session.usage({breakdown:'full',columns:60}))}));}`);
 await h.host.setBundle('usage-caller',api=>loadPluginMods(inspectPlugin(root),api,{},root,()=>({session_id:h.session.id}),life.signal));await h.host.emit('session_start',{reason:'startup'});
 const result=JSON.parse((await h.host.commands.get('usage-count')!.run('',h.host.publicApi()))!);assert.equal(result.context.breakdown.measurement.kind,'provider');assert.equal(result.context.breakdown.measurement.provider,'fixture');assert.equal(result.context.breakdown.measurement.format,'responses');assert.ok(count>=4);
});
