import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,mkdirSync,renameSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {PluginChangeWatcher} from '../src/plugins/watcher.js';
import {CommandQueue} from '../src/extensions/command-queue.js';
function fixture(t:{after(fn:()=>void):void}) {
 const root=mkdtempSync(join(tmpdir(),'talos-watch-')),pkg=join(root,'pkg'),config=join(root,'plugins.json');
 mkdirSync(pkg);writeFileSync(join(pkg,'entry.mjs'),'first');
 const queue=new CommandQueue();let reloads=0;const errors:unknown[]=[];
 const watcher=new PluginChangeWatcher({paths:()=>({roots:[pkg],files:[config]}),schedule:(work,signal)=>queue.enqueue(work,signal),refresh:async()=>{reloads++;},onError:error=>errors.push(error)});
 t.after(()=>{watcher.close();queue.close();rmSync(root,{recursive:true,force:true});});
 const drain=async()=>{await queue.drain(async work=>{await work(new AbortController().signal);return true;});await new Promise(resolve=>setImmediate(resolve));};
 return {root,pkg,config,queue,watcher,errors,drain,reloads:()=>reloads};
}
test('watcher coalesces edits and reloads only when the command queue grants idle',async t=>{
 const f=fixture(t);await f.watcher.check();
 writeFileSync(join(f.pkg,'entry.mjs'),'second');await f.watcher.check();assert.equal(f.queue.pending,1);
 await f.queue.drain(async()=>false);assert.equal(f.reloads(),0);
 writeFileSync(join(f.pkg,'helper.mjs'),'new helper');await f.watcher.check();assert.equal(f.queue.pending,1);
 await f.drain();assert.equal(f.reloads(),1);await f.watcher.check();assert.equal(f.queue.pending,0);assert.deepEqual(f.errors,[]);
});
test('watcher detects atomic configuration replacement, new files and deletions but ignores data and identical rewrites',async t=>{
 const f=fixture(t);await f.watcher.check();
 writeFileSync(f.config,'{}');await f.watcher.check();await f.drain();assert.equal(f.reloads(),1);
 writeFileSync(f.config,'{}');mkdirSync(join(f.pkg,'.data'));writeFileSync(join(f.pkg,'.data','state'),'ignored');
 await f.watcher.check();assert.equal(f.queue.pending,0);
 const temp=join(f.root,'replacement');writeFileSync(temp,'{"enabled":false}');renameSync(temp,f.config);
 await f.watcher.check();await f.drain();assert.equal(f.reloads(),2);
 rmSync(join(f.pkg,'entry.mjs'));await f.watcher.check();await f.drain();assert.equal(f.reloads(),3);
});
test('closing watcher cancels a pending reload',async t=>{
 const f=fixture(t);await f.watcher.check();writeFileSync(f.config,'{}');await f.watcher.check();
 f.watcher.close();await f.drain();assert.equal(f.reloads(),0);assert.equal(f.queue.pending,0);assert.deepEqual(f.errors,[]);
});
test('edits during reload are detected on the following check',async t=>{
 const root=mkdtempSync(join(tmpdir(),'talos-watch-during-')),file=join(root,'config');writeFileSync(file,'first');
 const queue=new CommandQueue();let reloads=0;
 const watcher=new PluginChangeWatcher({paths:()=>({roots:[],files:[file]}),schedule:(work,signal)=>queue.enqueue(work,signal),refresh:async()=>{if(++reloads===1)writeFileSync(file,'third');},onError:error=>{throw error;}});
 t.after(()=>{watcher.close();queue.close();rmSync(root,{recursive:true,force:true});});
 await watcher.check();writeFileSync(file,'second');await watcher.check();
 const drain=async()=>{await queue.drain(async work=>{await work(new AbortController().signal);return true;});await new Promise(resolve=>setImmediate(resolve));};
 await drain();await watcher.check();assert.equal(queue.pending,1);await drain();assert.equal(reloads,2);
});
