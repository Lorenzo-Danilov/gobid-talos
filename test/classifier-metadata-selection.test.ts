import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ModelCatalog,type CatalogModel} from '../src/providers/model-catalog.js';
import {ProviderRegistry} from '../src/providers/registry.js';
import {classifierModel} from '../src/core/mod-model-selection.js';
import {ToolRegistry} from '../src/tools/registry.js';
import {registerModServices} from '../src/tools/mod-services.js';
import {loadModelsDev} from '../src/providers/models-dev.js';
import {buildConfig} from '../src/core/config.js';
import {invokeToolCall} from '../src/core/tool-executor.js';
import {readSessionUsage} from '../src/core/session-usage.js';
import type {CompletionRequest} from '../src/core/types.js';
function row(id:string,cost:Record<string,number>,extra:Partial<CatalogModel>={}):CatalogModel{
 return {provider:'fixture',id,name:id,inputModalities:['text'],outputModalities:['text'],context:100000,cost,...extra};
}
function setup(models:readonly string[],rows:readonly CatalogModel[]){
 const providers=new ProviderRegistry();providers.register({id:'fixture',models,complete:async()=>{throw Error('No inference expected');}});
 const catalog=new ModelCatalog(rows);return {providers,catalog,select:(inputTokens=1000,outputTokens=128)=>classifierModel(providers,'fixture/main',undefined,undefined,{catalog,inputTokens,outputTokens})};
}
test('classifier uses published model-specific input/output prices instead of lexical small-name ordering',()=>{
 const f=setup(['main','gpt-99-mini','compact'],[row('main',{input:10,output:30}),row('gpt-99-mini',{input:2,output:6}),row('compact',{input:0.1,output:0.3})]);
 assert.equal(f.select(),'fixture/compact');
 const weighted=setup(['main','cheap-input','cheap-output'],[row('main',{input:20,output:20}),row('cheap-input',{input:0.1,output:20}),row('cheap-output',{input:1,output:0.1})]);
 assert.equal(weighted.select(10000),'fixture/cheap-input');assert.equal(weighted.select(20),'fixture/cheap-output');
});
test('only eligible text generators that fit context/input/output limits participate in automatic ranking',()=>{
 const f=setup(['main','image','retired','short-context','short-input','short-output','fit'],[
  row('main',{input:10,output:10}),row('image',{input:0,output:0},{outputModalities:['image']}),row('retired',{input:0,output:0},{status:'retired'}),
  row('short-context',{input:0,output:0},{context:1050}),row('short-input',{input:0,output:0},{inputLimit:999}),row('short-output',{input:0,output:0},{outputLimit:127}),
  row('fit',{input:1,output:1},{context:1128,inputLimit:1000,outputLimit:128})]);
 assert.equal(f.select(1000,128),'fixture/fit');
 const unusable=setup(['main','gpt-mini'],[row('main',{input:1,output:1},{outputModalities:['embedding']}),row('gpt-mini',{input:0,output:0},{inputLimit:10})]);
 assert.throws(()=>unusable.select(),/Nessun modello testuale/);
});
test('missing, partial and invalid pricing is never treated as free, while explicit zero prices are valid',()=>{
 const f=setup(['main','unknown','partial','invalid','free'],[row('main',{input:10,output:10}),row('unknown',{}),row('partial',{input:0}),row('invalid',{input:-1,output:0}),row('free',{input:0,output:0})]);
 assert.equal(f.select(),'fixture/free');
 const unknown=setup(['main','gpt-5-mini'],[row('main',{}),row('gpt-5-mini',{input:NaN,output:Infinity})]);
 assert.equal(unknown.select(),'fixture/gpt-5-mini');
});
test('deprecated models are deprioritized without treating an otherwise usable current model as retired',()=>{
 const f=setup(['main','old','current'],[row('main',{input:10,output:10}),row('old',{input:0,output:0},{status:'deprecated'}),row('current',{input:1,output:1})]);
 assert.equal(f.select(),'fixture/current');
 const only=setup(['main'],[row('main',{}, {status:'deprecated'})]);assert.equal(only.select(),'fixture/main');
});
test('stable candidates and explicit preferences remain deterministic without borrowing another endpoint vendor',()=>{
 const f=setup(['main','preview-mini','stable','stable2'],[
  row('main',{input:20,output:20}),row('preview-mini',{input:0,output:0}),row('stable',{input:1,output:1}),row('stable2',{input:1,output:1},{structuredOutput:true})]);
 assert.equal(f.select(),'fixture/stable2');
 assert.equal(classifierModel(f.providers,'fixture/main','fixture/main',undefined,{catalog:f.catalog}),'fixture/main');
 assert.equal(classifierModel(f.providers,'fixture/main',undefined,'fixture/main',{catalog:f.catalog}),'fixture/main');
 const providers=new ProviderRegistry();providers.register({id:'router',models:['vendor/main','vendor/compact','elsewhere/free'],complete:async()=>{throw Error('No inference expected');}});
 const catalog=new ModelCatalog([row('vendor/main',{input:10,output:10},{provider:'router'}),row('vendor/compact',{input:1,output:1},{provider:'router'}),
  row('elsewhere/free',{input:0,output:0},{provider:'router'}),row('vendor/unadvertised',{input:0,output:0},{provider:'router'})]);
 assert.equal(classifierModel(providers,'router/vendor/main',undefined,undefined,{catalog}),'router/vendor/compact');
 const directOnly=new ModelCatalog([row('compact',{input:0,output:0},{provider:'another-endpoint'})]);
 assert.equal(classifierModel(f.providers,'fixture/main',undefined,undefined,{catalog:directOnly}),'fixture/preview-mini');
});
test('the native classifier uses cached metadata offline, budgets the actual labels/input, and retains consent/accounting',async t=>{
 const root=mkdtempSync(join(tmpdir(),'classifier-metadata-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const env={HOME:root,TALOS_NO_GLOBAL_CONFIG:'1',TALOS_CONFIG_DIR:join(root,'config')};let loads=0;
 await loadModelsDev(env,{force:true,fetch:async()=>{loads++;return Response.json({fixture:{models:{
  main:{modalities:{input:['text'],output:['text']},cost:{input:10,output:10},limit:{context:100000}},
  narrow:{modalities:{input:['text'],output:['text']},cost:{input:0,output:0},limit:{context:400}},
  compact:{modalities:{input:['text'],output:['text']},cost:{input:0.1,output:0.2},limit:{context:100000}},
 }}});}});
 const providers=new ProviderRegistry(),tools=new ToolRegistry(),requests:CompletionRequest[]=[],consents:string[]=[];
 providers.register({id:'fixture',models:['main','narrow','compact'],complete:async request=>{requests.push(request);return{text:'bug',toolCalls:[],stopReason:'end',usage:{inputTokens:10,outputTokens:1}};}});
 const config=buildConfig({cwd:root,model:'fixture/main',env});registerModServices(tools,()=>providers,()=>config);
 const ctx={cwd:root,env,tools,sessionId:'classifier',sessionDir:config.sessionDir,signal:new AbortController().signal,
  confirm:async(_action:string,detail:string)=>{consents.push(detail);return true;}};
 const fetch=globalThis.fetch;t.after(()=>{globalThis.fetch=fetch;});globalThis.fetch=async()=>{throw Error('Classification selection must not use network');};
 const invoke=(extra={})=>invokeToolCall({type:'tool_call',id:'classify',name:'model_classify',input:{text:'x'.repeat(2000),labels:['bug','feature']}},{...ctx,...extra});
 const result=await invoke();assert.equal(result.isError,false,result.output);assert.equal(JSON.parse(result.output).label,'bug');
 assert.equal(loads,1);assert.equal(requests[0]!.model,'compact');assert.equal(requests[0]!.effort,'');assert.deepEqual(requests[0]!.tools,[]);
 assert.ok(consents.some(detail=>detail.includes('fixture/compact')));assert.equal(readSessionUsage(config.sessionDir,ctx.sessionId).records.length,1);
 const denied=await invoke({confirm:async()=>false});assert.equal(denied.isError,true);assert.equal(requests.length,1);
});
