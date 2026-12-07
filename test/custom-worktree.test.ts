import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync,existsSync,renameSync,symlinkSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {ExtensionHost} from '../src/extensions/loader.js';
import {ToolRegistry} from '../src/tools/registry.js';
import {createHookWorktree,removeHookWorktree} from '../src/gobidgroup/worktree-hooks.js';
import {customWorktreeDirectoryOffset} from '../src/gobidgroup/agent-worktree-directory.js';
import {runKingdomWarm} from '../src/gobidgroup/kingdom.js';
import {ProviderRegistry} from '../src/providers/registry.js';
import {builtinTools} from '../src/tools/builtin.js';
import {buildConfig} from '../src/core/config.js';
import {worktreeDir} from '../src/gobidgroup/worktree.js';
import type {Harness} from '../src/core/bootstrap.js';
function fixture(t:{after(fn:()=>void):void}){
 const root=mkdtempSync(join(tmpdir(),'hook-workspace-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 return {root,dir:join(root,'worker'),branch:'worker/test',base:'hook',host:new ExtensionHost(new ToolRegistry(),root),
  signal:new AbortController().signal,confirm:async()=>true};
}
test('non-Git lifecycle delegates creation and removal without implicit filesystem deletion',async t=>{
 const opts=fixture(t),events:string[]=[];let remove=false;
 opts.host.publicApi().on('lifecycle',event=>{
  events.push(event.event);const data=event.data as any;assert.equal(data.backend,'hook');
  if(event.event==='WorktreeCreate'){mkdirSync(data.worktree_path);return {worktreePath:data.worktree_path};}
  if(event.event==='WorktreeRemove'&&remove)rmSync(data.worktree_path,{recursive:true});
 });
 const created=await createHookWorktree(opts);assert.equal(created.code,0,created.stderr);assert.equal(created.backend,'hook');
 writeFileSync(join(opts.dir,'result'),'Keep until explicit backend cleanup');
 const retained=await removeHookWorktree(opts.root,opts.dir,opts.host,opts.signal);assert.equal(retained.code,1);assert.match(retained.stderr,/nessuna cancellazione/);
 assert.ok(existsSync(join(opts.dir,'result')));remove=true;
 assert.equal((await removeHookWorktree(opts.root,opts.dir,opts.host,opts.signal)).code,0);
 assert.equal(existsSync(opts.dir),false);assert.deepEqual(events,['WorktreeCreate','WorktreeRemove','WorktreeRemove']);
});
test('missing, blocked, ambiguous and preexisting custom workspaces never fall back to shared cwd',async t=>{
 const missing=fixture(t);assert.equal((await createHookWorktree(missing)).code,1);assert.equal(existsSync(missing.dir),false);
 const blocked=fixture(t);blocked.host.publicApi().on('lifecycle',()=>({block:true,reason:'Denied'}));
 assert.match((await createHookWorktree(blocked)).stderr,/Denied/);assert.equal(existsSync(blocked.dir),false);
 const preexisting=fixture(t);mkdirSync(preexisting.dir);let calls=0;preexisting.host.publicApi().on('lifecycle',()=>{calls++;});
 assert.equal((await createHookWorktree(preexisting)).code,1);assert.equal(calls,0);
 const ambiguous=fixture(t);ambiguous.host.publicApi().on('lifecycle',()=>({worktreePath:'/one'}));ambiguous.host.publicApi().on('lifecycle',()=>({worktreePath:'/two'}));
 assert.match((await createHookWorktree(ambiguous)).stderr,/un solo workspace/);
});
test('source roots, symlinks, replacement identities and unowned paths are not adopted or cleaned',async t=>{
 const source=fixture(t);source.host.publicApi().on('lifecycle',()=>({worktreePath:source.root}));assert.match((await createHookWorktree(source)).stderr,/sorgente/);
 assert.equal((await removeHookWorktree(source.root,source.root,source.host,source.signal)).code,1);assert.ok(existsSync(source.root));
 const replaced=fixture(t);let removals=0;
 replaced.host.publicApi().on('lifecycle',event=>{if(event.event==='WorktreeCreate'){mkdirSync(replaced.dir);return {worktreePath:replaced.dir};}removals++;});
 assert.equal((await createHookWorktree(replaced)).code,0);renameSync(replaced.dir,replaced.dir+'-old');mkdirSync(replaced.dir);
 assert.match((await removeHookWorktree(replaced.root,replaced.dir,replaced.host,replaced.signal)).stderr,/Identità/);assert.equal(removals,0);
 if(process.platform!=='win32'){
  const linked=fixture(t);mkdirSync(join(linked.root,'actual'));linked.host.publicApi().on('lifecycle',()=>{symlinkSync(join(linked.root,'actual'),linked.dir,'dir');return {worktreePath:linked.dir};});
  assert.match((await createHookWorktree(linked)).stderr,/symlink/);
 }
});
test('alternative custom workspaces require adoption consent, and aborted hooks preserve their resources',async t=>{
 const opts=fixture(t),alternative=join(opts.root,'alternative');let approvals=0;
 opts.host.publicApi().on('lifecycle',()=>{mkdirSync(alternative);return {worktreePath:alternative};});
 const result=await createHookWorktree({...opts,confirm:async()=>{approvals++;return false;}});
 assert.equal(result.code,1);assert.equal(approvals,1);assert.ok(existsSync(alternative));
 assert.equal((await removeHookWorktree(opts.root,alternative,opts.host,opts.signal)).code,1);
 const cancelled=fixture(t),life=new AbortController();cancelled.host.publicApi().on('lifecycle',()=>{mkdirSync(cancelled.dir);life.abort();return {worktreePath:cancelled.dir};});
 assert.equal((await createHookWorktree({...cancelled,signal:life.signal})).code,1);assert.ok(existsSync(cancelled.dir));
});
test('custom isolation is refused before hooks when consent is declined',async t=>{
 const opts=fixture(t);let hooks=0;opts.host.publicApi().on('lifecycle',()=>{hooks++;});
 const env={TALOS_NO_GLOBAL_CONFIG:'1'},config=buildConfig({cwd:opts.root,env});
 const harness={config,env,host:opts.host,fsRoots:[]} as unknown as Harness;
 const reports=await runKingdomWarm({harness,kingdomId:'declined-'+randomUUID(),castles:[{slug:'worker',goal:'Inspect',isolation:'worktree'}],
  signal:opts.signal,confirm:async()=>false});
 assert.equal(reports[0]!.ok,false);assert.equal(hooks,0);assert.equal(existsSync(join(opts.root,'.talos')),false);
});
test('a native worker runs in its custom workspace, cannot write back to source, and retains its artifacts',async t=>{
 const opts=fixture(t),providers=new ProviderRegistry(),tools=new ToolRegistry();for(const tool of builtinTools)tools.register(tool);
 mkdirSync(join(opts.root,'app'));writeFileSync(join(opts.root,'app','source.txt'),'original');
 let calls=0,system='',instructions='';providers.register({id:'fixture',models:['m'],complete:async request=>{
  system=request.system;instructions=JSON.stringify(request.messages);calls++;
  if(calls===1)return {text:'',stopReason:'tool_use',toolCalls:[{type:'tool_call',id:'write',name:'write_file',input:{path:'result.txt',content:'custom artifact'}}]};
  if(calls===2)return {text:'',stopReason:'tool_use',toolCalls:[{type:'tool_call',id:'escape',name:'write_file',input:{path:join(opts.root,'app','source.txt'),content:'overwrite'}}]};
  return {text:'Done',stopReason:'end',toolCalls:[]};
 }});
 const kingdomId='custom-'+randomUUID(),dir=worktreeDir(kingdomId,'worker');t.after(()=>rmSync(dir,{recursive:true,force:true}));let removals=0;
 opts.host.publicApi().on('lifecycle',event=>{
  if(event.event==='WorktreeCreate'){const target=String((event.data as any).worktree_path);mkdirSync(join(target,'app'),{recursive:true});return {worktreePath:target};}
  if(event.event==='WorktreeRemove')removals++;
 });
 const env={TALOS_NO_GLOBAL_CONFIG:'1',TALOS_CONFIG_DIR:join(opts.root,'config')},config=buildConfig({cwd:opts.root,model:'fixture/m',env});
 const harness={providers,tools,config,env,host:opts.host,fsRoots:[]} as unknown as Harness;
 const failures:string[]=[];const reports=await runKingdomWarm({harness,kingdomId,castles:[{slug:'worker',goal:'Create artifact',cwd:join(opts.root,'app'),isolation:'worktree'}],
  signal:opts.signal,confirm:async()=>true,onEvent:(_slug,event)=>{if(event.type==='tool_result'&&event.result.isError)failures.push(event.result.callId);}});
 assert.equal(reports[0]!.ok,true,reports[0]!.error);assert.equal(reports[0]!.workspaceBackend,'hook');assert.equal(reports[0]!.branch,undefined);
 assert.equal(readFileSync(join(dir,'app','result.txt'),'utf8'),'custom artifact');assert.equal(readFileSync(join(opts.root,'app','source.txt'),'utf8'),'original');
 assert.ok(failures.includes('escape'));assert.ok(system.includes(join(dir,'app')));assert.ok(instructions.includes('Non presumere Git'));
 assert.equal(reports[0]!.recovery?.mergeRequired,false);assert.match(reports[0]!.summary,/integrazione manuale/);assert.equal(removals,0);
 assert.equal(customWorktreeDirectoryOffset(opts.root,join(opts.root,'app')),'app');
 assert.throws(()=>customWorktreeDirectoryOffset(opts.root,tmpdir()),/sorgente/);
});
