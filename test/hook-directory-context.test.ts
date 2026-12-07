import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,rmSync,writeFileSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ExtensionHost} from '../src/extensions/loader.js';
import {ToolRegistry} from '../src/tools/registry.js';
import {bindCommandHook} from '../src/hooks/bind.js';
import {normalizeHookSpec} from '../src/hooks/spec.js';
import {hookEnvironmentFile,resetCwdHookEnvironment} from '../src/hooks/environment.js';
import {trackCwd,settleCwd} from '../src/tools/shell-cwd.js';

test('hooks run in the current directory, keep it across reload and isolate foreign session events',async t=>{
 const root=mkdtempSync(join(tmpdir(),'talos-hook-cwd-')),next=join(root,'next');mkdirSync(next);t.after(()=>rmSync(root,{recursive:true,force:true}));
 const signal=new AbortController().signal,host=new ExtensionHost(new ToolRegistry(),root);
 const hook=normalizeHookSpec({command:process.execPath,args:['-e',"console.log(JSON.stringify({additionalContext:process.cwd()}))"]},'PreToolUse');
 const bind=()=>host.setBundle('cwd',api=>bindCommandHook(api,hook,{cwd:root,root,data:root,env:{},options:{},signal,context:()=>({session_id:'cwd-owner'})}));
 await bind();
 const run=async()=> (await host.emit('tool_call',{toolName:'read_file',input:{path:'data'},signal})).find(value=>value.systemAppend)?.systemAppend;
 assert.equal(await run(),root);
 const tracked=trackCwd('posix','pwd');writeFileSync(tracked.file!,next);settleCwd(tracked.file,'cwd-owner',root);
 await host.emit('lifecycle',{event:'CwdChanged',data:{old_cwd:root,new_cwd:next,session_id:'cwd-owner'},signal});assert.equal(await run(),next);
 await bind();assert.equal(await run(),next);
 await host.emit('lifecycle',{event:'CwdChanged',data:{new_cwd:root,session_id:'foreign'},signal});assert.equal(await run(),next);
 await host.setBundle('cwd',null);
});
test('late writes from a retired directory hook cannot restore expired environment variables',t=>{
 const root=mkdtempSync(join(tmpdir(),'talos-hook-epoch-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const env={TALOS_CONFIG_DIR:root};const startup=hookEnvironmentFile(env,'epoch-owner',true)!;writeFileSync(startup,'export STARTUP=kept\n');
 const old=hookEnvironmentFile(env,'epoch-owner',true,'cwd')!;writeFileSync(old,'export OLD=before\n');
 resetCwdHookEnvironment(env,'epoch-owner');const current=hookEnvironmentFile(env,'epoch-owner',true,'cwd')!;
 assert.notEqual(old,current);writeFileSync(old,'export OLD=late\n');writeFileSync(current,'export CURRENT=valid\n');
 assert.doesNotMatch(readFileSync(hookEnvironmentFile(env,'epoch-owner',false,'cwd')!,'utf8'),/OLD/);assert.match(readFileSync(startup,'utf8'),/STARTUP=kept/);
});

test('an async hook from the previous directory cannot append stale context after cd',async t=>{
 const root=mkdtempSync(join(tmpdir(),'talos-hook-stale-')),next=join(root,'next');mkdirSync(next);t.after(()=>rmSync(root,{recursive:true,force:true}));
 const signal=new AbortController().signal,host=new ExtensionHost(new ToolRegistry(),root);
 let done!:()=>void;const completed=new Promise<void>(resolve=>done=resolve);
 const hook=normalizeHookSpec({async:true,command:process.execPath,args:['-e',"setTimeout(()=>console.log(JSON.stringify({additionalContext:'STALE_DIRECTORY_CONTEXT'})),60)"]},'Notification');
 await host.setBundle('async-cwd',api=>bindCommandHook(api,hook,{cwd:root,root,data:root,env:{},options:{},signal,context:()=>({session_id:'async-owner'}),onRun:()=>done()}));
 await host.emit('lifecycle',{event:'Notification',data:{session_id:'async-owner'},signal});
 await host.emit('lifecycle',{event:'CwdChanged',data:{new_cwd:next,session_id:'async-owner'},signal});await completed;
 const result=await host.emit('context',{messages:[]});assert.doesNotMatch(JSON.stringify(result),/STALE_DIRECTORY_CONTEXT/);
 await host.setBundle('async-cwd',null);
});
