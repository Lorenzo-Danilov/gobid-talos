import {test} from 'node:test';
import assert from 'node:assert/strict';
import {MiddlewareRegistry} from '../src/extensions/middleware.js';
import {registerModEngine,prepareModEngine,guardedModApi,settleModEngines,setModEngineCohort,customModNamespace} from '../src/plugins/mod-engine.js';
import {hookToolContext} from '../src/hooks/tool-context.js';
import type {ToolContext} from '../src/core/types.js';
const context={} as any;
test('unloading a policy eagerly rebuilds surviving callers without waiting for another hook',async t=>{
 const registry=new MiddlewareRegistry(),caller=new AbortController(),policy=new AbortController();t.after(()=>{caller.abort();policy.abort();});
 const base=()=>({fs:{read:()=> 'allowed'}});
 registerModEngine(registry,{plugin:'policy',tier:'prepend',signal:policy.signal,build:async table=>{const {fs,...rest}=table;return rest;}});
 await prepareModEngine(registry,context,base,caller.signal);await settleModEngines(registry);
 const api=guardedModApi(registry,base(),caller.signal) as any;
 assert.throws(()=>api.fs.read(),/rimossa/);
 policy.abort();assert.equal((await settleModEngines(registry)).size,0);
 assert.equal(api.fs.read(),'allowed');
});
test('failed loads are diagnosed and removing the failed provider reconstructs every live table',async t=>{
 const registry=new MiddlewareRegistry(),first=new AbortController(),second=new AbortController(),bad=new AbortController();t.after(()=>{first.abort();second.abort();bad.abort();});
 const base=()=>({fs:{read:()=> 'ready'}});
 await prepareModEngine(registry,context,base,first.signal);await prepareModEngine(registry,context,base,second.signal);
 const a=guardedModApi(registry,base(),first.signal) as any,b=guardedModApi(registry,base(),second.signal) as any;
 registerModEngine(registry,{plugin:'broken',signal:bad.signal,build:async()=>{throw Error('load failed');}});
 assert.equal((await settleModEngines(registry)).size,2);
 assert.throws(()=>a.fs.read(),/ricostruzione/);
 bad.abort();assert.equal((await settleModEngines(registry)).size,0);assert.equal(a.fs.read(),'ready');assert.equal(b.fs.read(),'ready');
});
test('reload replaces custom namespaces, pins the load cohort and removes stale diagnostics',async t=>{
 const registry=new MiddlewareRegistry(),caller=new AbortController(),old=new AbortController(),next=new AbortController();t.after(()=>{caller.abort();old.abort();next.abort();});
 const seen:string[][]=[];
 setModEngineCohort(registry,['org','words','consumer']);
 registerModEngine(registry,{plugin:'words',signal:old.signal,build:async(table,_ctx,plugins)=>{seen.push([...plugins]);return {...table,words:{echo:()=> 'old'}};}});
 const api=customModNamespace(registry,'words',context,()=>({}),caller.signal) as any;
 assert.equal(await api.echo(),'old');
 setModEngineCohort(registry,['words']);old.abort();
 registerModEngine(registry,{plugin:'words',signal:next.signal,build:async(table,_ctx,plugins)=>{seen.push([...plugins]);return {...table,words:{echo:()=> 'new'}};}});
 assert.equal((await settleModEngines(registry)).size,0);assert.equal(await api.echo(),'new');
 assert.deepEqual(seen[0],['org','words','consumer']);assert.deepEqual(seen.at(-1),['words']);
});
test('automatic rebuild keeps separate worker context and excludes disposed callers',async t=>{
 const registry=new MiddlewareRegistry(),first=new AbortController(),second=new AbortController(),provider=new AbortController();t.after(()=>{first.abort();second.abort();provider.abort();});
 const seen:string[]=[],base=()=>({fs:{read:()=> 'ok'}});
 const owner=(id:string):ToolContext=>({cwd:id,sessionId:id,signal:first.signal,extensionContextFactory:signal=>({cwd:id,sessionId:id,signal})} as ToolContext);
 await hookToolContext.run(owner('worker-a'),()=>prepareModEngine(registry,context,base,first.signal));
 await hookToolContext.run(owner('worker-b'),()=>prepareModEngine(registry,context,base,second.signal));
 second.abort();
 registerModEngine(registry,{plugin:'observe',signal:provider.signal,build:async table=>{seen.push(hookToolContext.getStore()!.sessionId!);return table;}});
 await settleModEngines(registry);assert.deepEqual(seen,['worker-a']);
});
test('a provider replaced during an awaited rebuild cannot publish the superseded table',async t=>{
 const registry=new MiddlewareRegistry(),caller=new AbortController(),old=new AbortController(),next=new AbortController();t.after(()=>{caller.abort();old.abort();next.abort();});
 await prepareModEngine(registry,context,()=>({}),caller.signal);
 let started!:()=>void;const entered=new Promise<void>(resolve=>started=resolve);
 registerModEngine(registry,{plugin:'words',signal:old.signal,build:async table=>{started();await new Promise(()=>{});return table;}});
 await entered;old.abort();registerModEngine(registry,{plugin:'words',signal:next.signal,build:async table=>({...table,words:{echo:()=> 'latest'}})});
 assert.equal((await settleModEngines(registry)).size,0);
 const api=customModNamespace(registry,'words',context,()=>({}),caller.signal) as any;
 assert.equal(await api.echo(),'latest');
});

test('repeated rebuilds retain the original live context factory even if returned contexts omit it',async t=>{
 const registry=new MiddlewareRegistry(),caller=new AbortController(),provider=new AbortController(),next=new AbortController();t.after(()=>{caller.abort();provider.abort();next.abort();});
 let cwd='first';const seen:string[]=[];
 const context={cwd,sessionId:'worker',signal:caller.signal,extensionContextFactory:(signal:AbortSignal)=>({cwd,sessionId:'worker',signal})} as ToolContext;
 await hookToolContext.run(context,()=>prepareModEngine(registry,{} as any,()=>({}),caller.signal));
 const build=async(table:Record<string,unknown>)=>{seen.push(hookToolContext.getStore()!.cwd);return table;};
 registerModEngine(registry,{plugin:'observe',signal:provider.signal,build});await settleModEngines(registry);
 cwd='second';registerModEngine(registry,{plugin:'second',signal:next.signal,build});await settleModEngines(registry);
 assert.ok(seen.includes('second'));assert.equal(seen.at(-1),'second');
});
