import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {GobidGroupPlanStore} from '../src/gobidgroup/plan-store.js';
import {CommandQueue} from '../src/extensions/command-queue.js';

const sleep=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));

test('plan version changes only when the plan file changes',()=>{
 const dir=mkdtempSync(join(tmpdir(),'talos-planv-'));
 assert.equal(GobidGroupPlanStore.version(dir,'s1'),'none');
 const store=GobidGroupPlanStore.open(dir,'s1');
 store.setCastle('master','Piano',['uno','due']);
 const first=GobidGroupPlanStore.version(dir,'s1');assert.notEqual(first,'none');
 assert.equal(GobidGroupPlanStore.version(dir,'s1'),first,'nessuna modifica: stessa versione');
 store.mark('master','T01','running');
 assert.notEqual(GobidGroupPlanStore.version(dir,'s1'),first);
});

test('command queue notifies on enqueue so the host can drain without polling',async()=>{
 let notified=0;const queue=new CommandQueue(()=>{notified++;});
 const done=queue.enqueue(async()=>'ok',new AbortController().signal);
 assert.equal(notified,1);assert.equal(queue.pending,1);
 let busy=true;const start=async(task:(signal:AbortSignal)=>Promise<void>)=>{if(busy)return false;await task(new AbortController().signal);return true;};
 await queue.drain(start);assert.equal(queue.pending,1,'host occupato: il comando resta in coda');
 busy=false;await queue.drain(start);assert.equal(await done,'ok');assert.equal(queue.pending,0);
 queue.close();assert.equal(queue.isClosed,true);
});

test('extension host drains on enqueue and retries only while commands wait',async()=>{
 const {ExtensionHost}=await import('../src/extensions/loader.js');
 const host=Object.create(ExtensionHost.prototype) as InstanceType<typeof ExtensionHost>&{bindings:Record<string,unknown>};
 Object.defineProperty(host,'commandQueue',{value:new CommandQueue(()=>host.scheduleCommandDrain(0))});
 let busy=true,attempts=0;
 host.bindings={startQueuedCommand:async(task:(signal:AbortSignal)=>Promise<void>)=>{attempts++;if(busy)return false;await task(new AbortController().signal);return true;}};
 const done=host.commandQueue.enqueue(async()=>'eseguito',new AbortController().signal);
 await sleep(20);assert.ok(attempts>=1,'primo tentativo subito, senza timer fisso');
 busy=false;assert.equal(await done,'eseguito');
 const settled=attempts;await sleep(200);
 assert.equal(attempts,settled,'coda vuota: nessun altro tentativo');
 host.commandQueue.close();
});

test('TUI no longer polls the command queue or runtime events with fixed timers',()=>{
 const repl=readFileSync(new URL('../src/tui/repl.ts',import.meta.url),'utf8');
 const runtime=readFileSync(new URL('../src/core/command-runtime.ts',import.meta.url),'utf8');
 assert.doesNotMatch(repl,/setInterval\(\(\) => \{ void harness\.host\.drainCommands/);
 assert.doesNotMatch(repl,/setInterval\(\(\) => \{\s*runtimeEvents\.wake/);
 assert.doesNotMatch(runtime,/setInterval/);
 assert.match(repl,/runtimeEvents\.subscribe/);
});
