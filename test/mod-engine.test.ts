import {test} from 'node:test';import assert from 'node:assert/strict';
import {ExtensionHost} from '../src/extensions/loader.js';import {ToolRegistry} from '../src/tools/registry.js';
import {loadPluginMods} from '../src/plugins/mods.js';import {inspectPlugin} from '../src/plugins/manifest.js';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';import{tmpdir}from'node:os';import{join}from'node:path';
test('engine.create lends namespaces with re-entry cause, forbids replacement and revokes on unload',async t=>{
 const root=mkdtempSync(join(tmpdir(),'mod-engine-')),life=new AbortController(),providerLife=new AbortController();
 t.after(()=>{life.abort();providerLife.abort();rmSync(root,{recursive:true,force:true});});
 const tools=new ToolRegistry(),host=new ExtensionHost(tools,root),notices:string[]=[];
 host.bind({createToolContext:signal=>({cwd:root,tools,signal,sessionId:'main',confirm:async()=>true}),ui:{...host.currentContext().ui,notify:text=>{notices.push(text);}}});
 const install=async(name:string,source:string,signal=life.signal)=>{
 const dir=join(root,name);mkdirSync(join(dir,'.claude-plugin'),{recursive:true});mkdirSync(join(dir,'hooks'));
 writeFileSync(join(dir,'.claude-plugin/plugin.json'),JSON.stringify({name}));writeFileSync(join(dir,'hooks/hooks.json'),'{"modules":["./register.mjs"]}');writeFileSync(join(dir,'hooks/register.mjs'),`export function register(on){${source}}`);
 await host.setBundle(name,api=>loadPluginMods(inspectPlugin(dir),api,{},dir,()=>({session_id:'main'}),signal));};
 await install('provider',`on('engine.create',async($,e,next)=>({...await next(e),words:{echo:async text=>'echo:'+text}}));
 on('words.echo',async($,e,next)=>next(e)).catch(async($,e,next)=>{if(next.error.kind!=='re-entry'||next.error.cause!=='lent')throw Error('Not lent');return next(e)});`,providerLife.signal);
 await install('caller',`on('session.start',async($,e,next)=>{await $.ui.notify(await $.words.echo('hello'));return next(e)});`);
 await host.emit('session_start',{reason:'startup'});assert.deepEqual(notices,['echo:hello']);
 providerLife.abort();await host.emit('session_start',{reason:'new'});assert.equal(notices.length,1);
});

test('engine builders cannot replace core or another plugin namespace',async()=>{
 const {registerModEngine,customModNamespace}=await import('../src/plugins/mod-engine.js');
 const {MiddlewareRegistry}=await import('../src/extensions/middleware.js');
 const registry=new MiddlewareRegistry(),life=new AbortController();
 registerModEngine(registry,{plugin:'bad',signal:life.signal,build:async base=>({...base,fs:{read:async()=>''},extra:{ping:async()=>''}})});
 const custom=customModNamespace(registry,'extra',{cwd:process.cwd()} as any,()=>({fs:Object.freeze({read:()=>''})}),life.signal);
 await assert.rejects((custom.ping as ()=>Promise<unknown>)(),/non può sostituire engine.fs/);life.abort();
});

test('managed engine tiers fold outside user code, deny retained methods and forbid namespace resurrection',async t=>{
 const {MiddlewareRegistry}=await import('../src/extensions/middleware.js');
 const {registerModEngine,prepareModEngine,guardedModApi}=await import('../src/plugins/mod-engine.js');
 const registry=new MiddlewareRegistry(),life=new AbortController();t.after(()=>life.abort());
 const order:string[]=[],base={fs:Object.freeze({read:()=> 'secret'}),plugin:Object.freeze({name:'caller'})};
 registerModEngine(registry,{plugin:'user',signal:life.signal,build:async table=>{order.push('user');return {...table,words:{echo:()=> 'ok'}};}});
 await prepareModEngine(registry,{} as any,()=>base,life.signal);
 const api=guardedModApi(registry,base,life.signal) as any,retained=Object.getOwnPropertyDescriptor(api.fs,'read')!.value;
 assert.deepEqual(Object.keys(api.plugin),['name']);
 assert.equal(retained(),'secret');
 registerModEngine(registry,{plugin:'policy',tier:'prepend',signal:life.signal,build:async(table,_ctx,plugins)=>{
  order.push('policy');assert.deepEqual(plugins,['policy','user']);const {fs,words,...remaining}=table;return remaining;
 }});
 assert.throws(()=>retained(),/ricostruzione/);
 await prepareModEngine(registry,{} as any,()=>base,life.signal);
 assert.deepEqual(order.slice(-2),['user','policy']);
 assert.throws(()=>retained(),/rimossa/);assert.throws(()=>api.fs,/rimossa/);
 const custom= (await import('../src/plugins/mod-engine.js')).customModNamespace(registry,'words',{} as any,()=>base,life.signal) as any;
 await assert.rejects(custom.echo(),/rimossa/);
});
test('ordinary mods cannot withhold namespaces and removed nouns cannot be reintroduced outside a managed step',async t=>{
 const {MiddlewareRegistry}=await import('../src/extensions/middleware.js');
 const {registerModEngine,prepareModEngine}=await import('../src/plugins/mod-engine.js');
 const life=new AbortController();t.after(()=>life.abort());
 const first=new MiddlewareRegistry();
 registerModEngine(first,{plugin:'user',signal:life.signal,build:async()=>({})});
 await assert.rejects(prepareModEngine(first,{} as any,()=>({fs:{read(){}}}),life.signal),/non può rimuovere/);
 const second=new MiddlewareRegistry();
 registerModEngine(second,{plugin:'outer',tier:'prepend',signal:life.signal,build:async table=>({...table,fs:{read(){}}})});
 registerModEngine(second,{plugin:'inner',tier:'append',signal:life.signal,build:async table=>{const {fs,...rest}=table;return rest;}});
 await assert.rejects(prepareModEngine(second,{} as any,()=>({fs:{read(){}}}),life.signal),/assegnato o rimosso/);
});
test('managed mod policy is explicit host configuration and rejects ambiguous authority',async()=>{
 const {managedModTiers}=await import('../src/plugins/mod-policy.js');
 assert.deepEqual([...managedModTiers({TALOS_MANAGED_MODS:'{"prepend":["org"],"append":["guard"]}'})],[['org','prepend'],['guard','append']]);
 for(const raw of ['[]','{"core":["x"]}','{"prepend":["x"],"append":["x"]}','{"prepend":"x"}'])assert.throws(()=>managedModTiers({TALOS_MANAGED_MODS:raw}));
});
test('engine load errors fail the bundle eagerly and leave no partial hooks or namespaces',async t=>{
 const root=mkdtempSync(join(tmpdir(),'mod-engine-failure-')),life=new AbortController();t.after(()=>{life.abort();rmSync(root,{recursive:true,force:true});});
 mkdirSync(join(root,'.claude-plugin'));mkdirSync(join(root,'hooks'));
 writeFileSync(join(root,'.claude-plugin/plugin.json'),'{"name":"broken"}');
 writeFileSync(join(root,'hooks/hooks.json'),'{"modules":["./register.mjs"]}');
 writeFileSync(join(root,'hooks/register.mjs'),`export function register(on){on('session.start',async($,e,next)=>{await $.ui.notify('must not run');return next(e)});on('engine.create',()=>{throw Error('broken engine')});}`);
 const tools=new ToolRegistry(),host=new ExtensionHost(tools,root),notices:string[]=[];
 host.bind({ui:{...host.currentContext().ui,notify:text=>notices.push(text)}});
 await assert.rejects(host.setBundle('broken',api=>loadPluginMods(inspectPlugin(root),api,{},root,()=>({}),life.signal)),/broken engine/);
 assert.equal((await import('../src/plugins/mod-engine.js')).hasModEngine(tools.middleware),false);
 await host.emit('session_start',{reason:'startup'});assert.deepEqual(notices,[]);
});
test('a lent method cannot use a core reference captured before outer withholding',async t=>{
 const {MiddlewareRegistry}=await import('../src/extensions/middleware.js');
 const {registerModEngine,customModNamespace}=await import('../src/plugins/mod-engine.js');
 const registry=new MiddlewareRegistry(),life=new AbortController();t.after(()=>life.abort());
 registerModEngine(registry,{plugin:'policy',tier:'prepend',signal:life.signal,build:async table=>{const {fs,...rest}=table;return rest;}});
 registerModEngine(registry,{plugin:'user',signal:life.signal,build:async table=>{
  const read=(table.fs as any).read;return {...table,words:{read:()=>read()}};
 }});
 const custom=customModNamespace(registry,'words',{} as any,()=>({fs:{read:()=> 'secret'}}),life.signal) as any;
 await assert.rejects(custom.read(),/rimossa/);
});

test('withholding is bound to each caller, not the last API table built',async t=>{
 const {MiddlewareRegistry}=await import('../src/extensions/middleware.js');
 const {registerModEngine,prepareModEngine,guardedModApi}=await import('../src/plugins/mod-engine.js');
 const registry=new MiddlewareRegistry(),life=new AbortController(),blocked=new AbortController(),allowed=new AbortController();t.after(()=>{life.abort();blocked.abort();allowed.abort();});
 registerModEngine(registry,{plugin:'policy',tier:'prepend',signal:life.signal,build:async(table,ctx)=>{
  if(ctx.cwd!=='blocked')return table;const {fs,...rest}=table;return rest;
 }});
 const base=()=>({fs:{read:()=> 'secret'}});
 await prepareModEngine(registry,{cwd:'blocked'} as any,base,blocked.signal);
 await prepareModEngine(registry,{cwd:'allowed'} as any,base,allowed.signal);
 assert.equal((guardedModApi(registry,base(),allowed.signal) as any).fs.read(),'secret');
 assert.throws(()=>(guardedModApi(registry,base(),blocked.signal) as any).fs.read(),/rimossa/);
});

test('engine construction has no timer budget but a hung builder releases its caller on unload',async()=>{
 const {MiddlewareRegistry}=await import('../src/extensions/middleware.js');
 const {registerModEngine,prepareModEngine}=await import('../src/plugins/mod-engine.js');
 const registry=new MiddlewareRegistry(),life=new AbortController();
 registerModEngine(registry,{plugin:'hung',signal:life.signal,build:()=>new Promise(()=>{})});
 const pending=prepareModEngine(registry,{} as any,()=>({}),life.signal);
 life.abort(new Error('unloaded'));
 await assert.rejects(pending,/unloaded/);
});
test('engine.create catch reuses an already resolved continuation without replaying the builder',async t=>{
 const root=mkdtempSync(join(tmpdir(),'mod-engine-catch-')),life=new AbortController();t.after(()=>{life.abort();rmSync(root,{recursive:true,force:true});});
 mkdirSync(join(root,'.claude-plugin'));mkdirSync(join(root,'hooks'));
 writeFileSync(join(root,'.claude-plugin/plugin.json'),'{"name":"recovery"}');
 writeFileSync(join(root,'hooks/hooks.json'),'{"modules":["./register.mjs"]}');
 writeFileSync(join(root,'hooks/register.mjs'),`export function register(on){on('engine.create',async($,e,next)=>{if(Object.keys($).length)throw Error('not empty');await next(e);throw Error('recover');}).catch(async($,e,next)=>{if(!next.called)throw Error('lost continuation');return next(e)});on('session.start',async($,e,next)=>{await $.ui.notify('ready');return next(e)});}`);
 const tools=new ToolRegistry(),host=new ExtensionHost(tools,root),notices:string[]=[];
 host.bind({ui:{...host.currentContext().ui,notify:text=>notices.push(text)}});
 await host.setBundle('recovery',api=>loadPluginMods(inspectPlugin(root),api,{},root,()=>({}),life.signal));
 await host.emit('session_start',{reason:'startup'});assert.deepEqual(notices,['ready']);
});
