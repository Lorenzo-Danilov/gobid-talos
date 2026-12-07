import {test} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {scaffoldPlugin,installPlugin} from '../src/plugins/store.js';
import {PluginRuntime} from '../src/plugins/runtime.js';
import {ExtensionHost} from '../src/extensions/loader.js';
import {ToolRegistry} from '../src/tools/registry.js';
function fixture(t:{after(fn:()=>void):void}){
 const root=mkdtempSync(join(tmpdir(),'plugin-native-reload-')),source=join(root,'source');
 const env={HOME:root,TALOS_CONFIG_DIR:join(root,'config')};
 scaffoldPlugin(source,'reload-demo','Reload fixture','Instructions',true);
 const tools=new ToolRegistry(),host=new ExtensionHost(tools,root),runtime=new PluginRuntime(host,tools,env,root);
 t.after(()=>{runtime.close();rmSync(root,{recursive:true,force:true});});
 return {root,source,env,host,runtime};
}

test('native plugin reload refreshes imported helpers and assets from a private graph and releases it',async t=>{
 const f=fixture(t);
 writeFileSync(join(f.source,'helper.mjs'),"export const value='first';");
 writeFileSync(join(f.source,'asset.txt'),'asset-first');
 writeFileSync(join(f.source,'extension.mjs'),`import {readFileSync} from 'node:fs';import {value} from './helper.mjs';
 export default api=>{api.registerCommand({name:'native-value',description:'Value',run:async()=>value+':'+readFileSync(new URL('./asset.txt',import.meta.url),'utf8')+':'+import.meta.url});};`);
 const installed=installPlugin(f.env,f.source);
 await f.runtime.reload();assert.equal(f.runtime.errors.size,0);
 const run=()=>f.host.commands.get('native-value')!.run('',f.host.publicApi());
 const first=String(await run()),firstUrl=first.slice(first.indexOf('file:'));assert.match(first,/^first:asset-first:/);
 const cache=dirname(fileURLToPath(firstUrl));assert.notEqual(cache,installed.root);assert.ok(existsSync(cache));
 writeFileSync(join(installed.root,'helper.mjs'),"export const value='second';");writeFileSync(join(installed.root,'asset.txt'),'asset-second');
 await f.runtime.reload();assert.equal(f.runtime.errors.size,0);
 const second=String(await run());assert.match(second,/^second:asset-second:/);assert.notEqual(first,second);assert.equal(existsSync(cache),false);
 const nextCache=dirname(fileURLToPath(second.slice(second.indexOf('file:'))));f.runtime.close();assert.equal(existsSync(nextCache),false);assert.equal(f.host.commands.has('native-value'),false);
});

test('reload requests serialize asynchronous entry registration instead of mixing generations',async t=>{
 const f=fixture(t),trace=join(f.root,'trace');
 writeFileSync(join(f.source,'extension.mjs'),`import {appendFileSync} from 'node:fs';export default async api=>{
 appendFileSync(${JSON.stringify(trace)},'start\\n');await new Promise(resolve=>setTimeout(resolve,20));
 api.registerCommand({name:'serial-native',description:'Serial',run:async()=> 'ready'});appendFileSync(${JSON.stringify(trace)},'end\\n');};`);
 installPlugin(f.env,f.source);await Promise.all([f.runtime.reload(),f.runtime.reload(),f.runtime.reload()]);
 assert.equal(readFileSync(trace,'utf8'),'start\nend\nstart\nend\nstart\nend\n');assert.equal(f.runtime.errors.size,0);assert.equal(f.runtime.generation,3);
 assert.equal(await f.host.commands.get('serial-native')!.run('',f.host.publicApi()),'ready');
});

test('pre-aborted reload preserves the loaded generation and a closed runtime cannot reload',async t=>{
 const f=fixture(t);writeFileSync(join(f.source,'extension.mjs'),`export default api=>api.registerCommand({name:'kept-native',description:'Kept',run:async()=> 'kept'});`);
 installPlugin(f.env,f.source);await f.runtime.reload();const generation=f.runtime.generation;
 const abort=new AbortController();abort.abort();await assert.rejects(f.runtime.reload(abort.signal));
 assert.equal(f.runtime.generation,generation);assert.equal(await f.host.commands.get('kept-native')!.run('',f.host.publicApi()),'kept');
 f.runtime.close();await assert.rejects(f.runtime.reload(),/chiuso/);assert.equal(f.host.commands.has('kept-native'),false);
});

test('a failed helper reload removes stale commands and a subsequent fixed generation recovers',async t=>{
 const f=fixture(t);
 writeFileSync(join(f.source,'helper.mjs'),"export const value='ready';");
 writeFileSync(join(f.source,'extension.mjs'),`import {value} from './helper.mjs';export default api=>api.registerCommand({name:'recover-native',description:'Value',run:async()=>value});`);
 const installed=installPlugin(f.env,f.source);await f.runtime.reload();assert.equal(f.runtime.errors.size,0);
 writeFileSync(join(installed.root,'helper.mjs'),'export const value = ;');await f.runtime.reload();
 assert.ok(f.runtime.errors.has('reload-demo'));assert.equal(f.host.commands.has('recover-native'),false);
 writeFileSync(join(installed.root,'helper.mjs'),"export const value='fixed';");await f.runtime.reload();assert.equal(f.runtime.errors.size,0);
 assert.equal(await f.host.commands.get('recover-native')!.run('',f.host.publicApi()),'fixed');
});

test('closing during native registration cancels queued reloads and prevents late registrations',async t=>{
 const f=fixture(t),started=join(f.root,'started');
 writeFileSync(join(f.source,'extension.mjs'),`import {writeFileSync} from 'node:fs';export default async api=>{writeFileSync(${JSON.stringify(started)},import.meta.url);await new Promise(resolve=>setTimeout(resolve,80));api.registerCommand({name:'late-native',description:'Late',run:async()=> 'late'});};`);
 installPlugin(f.env,f.source);
 const first=f.runtime.reload(),second=f.runtime.reload();const a=assert.rejects(first,/chiuso/),b=assert.rejects(second,/chiuso/);
 for(let i=0;i<100&&!existsSync(started);i++)await new Promise(resolve=>setTimeout(resolve,5));assert.ok(existsSync(started));
 const cache=dirname(fileURLToPath(readFileSync(started,'utf8')));f.runtime.close();await Promise.all([a,b]);assert.equal(existsSync(cache),false);
 await new Promise(resolve=>setTimeout(resolve,100));assert.equal(f.host.commands.has('late-native'),false);assert.equal(f.runtime.skills().length,0);
});

test('installed plugin watcher refreshes native commands at the idle queue boundary',async t=>{
 const {PluginChangeWatcher}=await import('../src/plugins/watcher.js');
 const f=fixture(t);
 writeFileSync(join(f.source,'extension.mjs'),`export default api=>api.registerCommand({name:'watched-value',description:'Value',run:async()=>'first'});`);
 const installed=installPlugin(f.env,f.source);await f.runtime.reload();
 let refreshes=0;
 const watcher=new PluginChangeWatcher({paths:()=>f.runtime.watchPaths(),schedule:(work,signal)=>f.host.commandQueue.enqueue(work,signal),refresh:async signal=>{await f.runtime.reload(signal);refreshes++;},onError:error=>{assert.fail(String(error));}});
 t.after(()=>watcher.close());await watcher.check();
 writeFileSync(join(installed.root,'extension.mjs'),`export default api=>api.registerCommand({name:'watched-value',description:'Value',run:async()=>'second'});`);
 await watcher.check();assert.equal(f.host.commandQueue.pending,1);
 const run=()=>f.host.commands.get('watched-value')!.run('',f.host.publicApi());assert.equal(await run(),'first');
 await f.host.commandQueue.drain(async work=>{await work(new AbortController().signal);return true;});
 await new Promise(resolve=>setImmediate(resolve));assert.equal(await run(),'second');assert.equal(refreshes,1);
 await watcher.check();assert.equal(f.host.commandQueue.pending,0);
});
