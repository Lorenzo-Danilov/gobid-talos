import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import type {AddressInfo} from 'node:net';
import {ProviderRegistry} from '../src/providers/registry.js';
import {OpenAICompatProvider} from '../src/providers/openai-compat.js';
import {LiveModelsProvider,fetchProviderModels,parseProviderModels} from '../src/providers/provider-models.js';
import {withRetry,retryConfigFromEnv} from '../src/providers/retry.js';
import type {Provider} from '../src/core/types.js';

test('configured providers supply model inventories without making inference requests',async t=>{
 let generation=0;const auth:string[]=[],paths:string[]=[];
 const server=createServer((req,res)=>{paths.push(req.url!);auth.push(req.headers.authorization??'');res.setHeader('content-type','application/json');
  if(req.url==='/v1/models')res.end(JSON.stringify({data:[{id:'fable-5.2',name:'Fable 5.2'},{id:'company/private-model',name:'Company'}]}));
  else {generation++;res.end('{}');}
 });server.listen(0,'127.0.0.1');await new Promise<void>(resolve=>server.once('listening',resolve));t.after(()=>server.close());
 const registry=new ProviderRegistry();registry.register(new OpenAICompatProvider('company','Company',`http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,'fixture-key',['old-5.1']));
 await registry.refreshModels({force:true});const provider=registry.get('company')!;
 assert.deepEqual(provider.models,['fable-5.2','company/private-model']);assert.equal(provider.modelsSource,'live');assert.equal(provider.modelLabels?.get('fable-5.2')?.label,'Fable 5.2');
 assert.deepEqual(paths,['/v1/models']);assert.deepEqual(auth,['Bearer fixture-key']);assert.equal(generation,0);
 registry.register(provider);assert.equal(registry.get('company'),provider,'registering a discovered provider does not double-wrap it');
});
test('Anthropic pagination stays on the configured origin and fails atomically on incomplete inventories',async()=>{
 const calls:{url:URL;init:RequestInit}[]=[];
 const fetcher:typeof fetch=async(input,init)=>{const url=new URL(String(input));calls.push({url,init:init!});return Response.json(url.searchParams.has('after_id')
  ?{data:[{id:'claude-fable-5-1',display_name:'Fable 5.1'}],has_more:false}
  :{data:[{id:'claude-fable-5-2',display_name:'Fable 5.2'},{id:'retired',lifecycle:'retired'}],has_more:true,last_id:'first'});};
 const rows=await fetchProviderModels('https://api.anthropic.com/v1',{'x-api-key':'fixture'},new AbortController().signal,true,fetcher);
 assert.deepEqual(rows?.map(row=>row.id),['claude-fable-5-2','claude-fable-5-1']);
 assert.equal(calls[0]!.url.searchParams.get('limit'),'1000');assert.equal(calls[1]!.url.searchParams.get('after_id'),'first');
 assert.ok(calls.every(call=>call.url.origin==='https://api.anthropic.com'&&call.init.redirect==='error'&&call.init.method==='GET'));
 const broken:typeof fetch=async()=>Response.json({data:[{id:'partial'}],has_more:true,last_id:'same'});
 assert.equal(await fetchProviderModels('https://api.anthropic.com/v1',{},new AbortController().signal,true,broken),undefined);
});
test('live inventory replaces hints, keeps the last good data offline, and accepts a real empty inventory',async()=>{
 let mode='success',queries=0;
 const inner:Provider={id:'fixture',models:['old'],supportsFastMode:true,countTokens:async()=>37,complete:async()=>({text:'ok',toolCalls:[],stopReason:'end'}),
  listModels:async()=>{queries++;if(mode==='offline')throw Error('offline');return mode==='empty'?[]:[{id:'new',label:'New'}];}};
 const registry=new ProviderRegistry();registry.register(withRetry(inner,retryConfigFromEnv({})));
 const signal=new AbortController().signal;await registry.refreshModels();const provider=registry.get('fixture')!;
 assert.deepEqual(provider.models,['new']);assert.equal(provider.supportsFastMode,true);assert.equal(await provider.countTokens!({} as any),37);
 await registry.refreshModels();assert.equal(queries,1);
 mode='offline';await registry.refreshModels({force:true});assert.deepEqual(provider.models,['new']);
 mode='empty';await registry.refreshModels({force:true});assert.deepEqual(provider.models,[]);assert.equal(provider.modelsSource,'live');
 assert.equal(registry.resolve('fixture/manually-specified')?.modelId,'manually-specified');
 assert.equal((await provider.complete({signal,model:'new'} as any)).text,'ok');
});
test('cancelling one waiter does not block its UI or cancel another catalog request',async()=>{
 let release!:(rows:{id:string;label:string}[])=>void;
 const pending=new Promise<{id:string;label:string}[]>(resolve=>release=resolve);
 const provider=new LiveModelsProvider({id:'fixture',models:[],complete:async()=>({text:'',toolCalls:[],stopReason:'end'}),listModels:()=>pending});
 const first=provider.listModels(new AbortController().signal),secondController=new AbortController();
 const second=provider.listModels(secondController.signal);secondController.abort(new Error('cancelled'));
 await assert.rejects(second,/cancelled/);release([{id:'new',label:'New'}]);await first;assert.deepEqual(provider.models,['new']);
});
test('redirects, malformed responses and oversized catalogs never expose credentials or replace the fallback',async t=>{
 let followed=0;const server=createServer((req,res)=>{if(req.url==='/v1/models'){res.writeHead(302,{location:'/stolen'});res.end();}else{followed++;res.end('{}');}});
 server.listen(0,'127.0.0.1');await new Promise<void>(resolve=>server.once('listening',resolve));t.after(()=>server.close());
 assert.equal(await fetchProviderModels(`http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,{authorization:'Bearer fixture'},new AbortController().signal),undefined);assert.equal(followed,0);
 for(const response of [Response.json({error:'not a catalog'}),new Response(new Uint8Array(8*1024*1024+1))]){
  assert.equal(await fetchProviderModels('https://provider.test/v1',{},new AbortController().signal,false,async()=>response),undefined);
 }
 assert.deepEqual(parseProviderModels({data:[null,{id:'bad\x1b'},{id:'ok',display_name:'Safe\x1b label'},{id:'ok'}, {id:'private',hidden:true}]}),[{id:'ok',label:'Safe  label'}]);
});
