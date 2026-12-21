import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync,existsSync,symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {worktreeDirectoryOffset,isolatedAgentDirectory,isolatedAgentRoots,isolatedFilePolicy} from '../src/gobidgroup/agent-worktree-directory.js';
import {runKingdomWarm} from '../src/gobidgroup/kingdom.js';
import {ProviderRegistry} from '../src/providers/registry.js';
import {ToolRegistry} from '../src/tools/registry.js';
import {builtinTools} from '../src/tools/builtin.js';
import {buildConfig} from '../src/core/config.js';
import {worktreeDir,runGit,removeWorktree,deleteBranch,vassalBranchName} from '../src/gobidgroup/worktree.js';
import type {Harness} from '../src/core/bootstrap.js';
function repo(t:any){
 const root=mkdtempSync(join(tmpdir(),'agent-worktree-cwd-'));
 t.after(()=>rmSync(root,{recursive:true,force:true}));
 execFileSync('git',['init','-q','-b','main'],{cwd:root});execFileSync('git',['config','user.email','fixture@example.test'],{cwd:root});execFileSync('git',['config','user.name','Fixture'],{cwd:root});
 mkdirSync(join(root,'app'));writeFileSync(join(root,'app','tracked.txt'),'base');writeFileSync(join(root,'root.txt'),'root');
 execFileSync('git',['add','.'],{cwd:root});execFileSync('git',['commit','-qm','base'],{cwd:root});return root;
}
test('worktree directories are checked against the selected base before creation',async t=>{
 const root=repo(t),signal=new AbortController().signal;
 assert.equal(await worktreeDirectoryOffset(root,join(root,'app'),'main',signal),'app');
 mkdirSync(join(root,'untracked'));
 await assert.rejects(worktreeDirectoryOffset(root,join(root,'untracked'),'main',signal),/assente/);
 await assert.rejects(worktreeDirectoryOffset(root,tmpdir(),'main',signal),/repository/);
});

test('worktree directory and root translation never authorize the original repository by accident',t=>{
 const root=repo(t),copy=mkdtempSync(join(tmpdir(),'agent-worktree-copy-'));t.after(()=>rmSync(copy,{recursive:true,force:true}));mkdirSync(join(copy,'app'));
 assert.equal(isolatedAgentDirectory(copy,'app'),join(copy,'app'));
 assert.deepEqual(isolatedAgentRoots(root,copy,join(root,'app'),[]),[join(copy,'app')]);
 assert.deepEqual(isolatedAgentRoots(root,copy,root,[]),[copy]);
 symlinkSync(root,join(copy,'escape'),'dir');assert.throws(()=>isolatedAgentDirectory(copy,'escape'),/fuori/);
});

test('an isolated worker starts in the mapped directory and its changes merge at the same relative path',async t=>{
 const root=repo(t),providers=new ProviderRegistry(),tools=new ToolRegistry();for(const tool of builtinTools)tools.register(tool);
 let requests=0,system='';const failures:string[]=[];providers.register({id:'fixture',models:['m'],complete:async request=>{requests++;system=request.system;return requests===1?{text:'',stopReason:'tool_use',toolCalls:[{type:'tool_call',id:'write',name:'write_file',input:{path:'result.txt',content:'isolated'}}]}:requests===2?{text:'',stopReason:'tool_use',toolCalls:[{type:'tool_call',id:'escape',name:'write_file',input:{path:join(root,'unwanted.txt'),content:'escape'}}]}:{text:'Done',stopReason:'end',toolCalls:[]};}});
 const data=mkdtempSync(join(tmpdir(),'agent-worktree-data-'));t.after(()=>rmSync(data,{recursive:true,force:true}));
 const env={HOME:data,TALOS_CONFIG_DIR:join(data,'config'),TALOS_NO_GLOBAL_CONFIG:'1'},config=buildConfig({cwd:root,model:'fixture/m',env});
 const harness={providers,tools,config,env,fsRoots:[]} as unknown as Harness,kingdomId='cwd-'+randomUUID(),slug='worker',dir=worktreeDir(kingdomId,slug);
 t.after(async()=>{if(existsSync(dir))await removeWorktree(root,dir);await deleteBranch(root,vassalBranchName(kingdomId,slug));});
 const reports=await runKingdomWarm({harness,kingdomId,castles:[{slug,goal:'Write a result',cwd:join(root,'app'),isolation:'worktree'}],signal:new AbortController().signal,confirm:async()=>true,onEvent:(_slug,e)=>{if(e.type==='tool_result'&&e.result.isError)failures.push(e.result.callId);}});
 assert.equal(reports[0]!.ok,true,reports[0]!.error);assert.equal(readFileSync(join(root,'app','result.txt'),'utf8'),'isolated');assert.equal(existsSync(join(root,'result.txt')),false);
 assert.ok(failures.includes('escape'));assert.equal(existsSync(join(root,'unwanted.txt')),false);assert.ok(system.includes(join(dir,'app')));assert.equal((await runGit(root,['status','--porcelain'])).stdout,'');
});

test('a runtime-hosted SSH target keeps the selected directory in its isolated worktree',async t=>{
 const root=repo(t),data=mkdtempSync(join(tmpdir(),'target-worktree-data-'));t.after(()=>rmSync(data,{recursive:true,force:true}));
 const providers=new ProviderRegistry(),tools=new ToolRegistry();for(const tool of builtinTools)tools.register(tool);
 let system='';providers.register({id:'fixture',models:['m'],complete:async request=>{system=request.system;return {text:'Done',stopReason:'end',toolCalls:[]};}});
 const platform=process.platform==='win32'?'windows':process.platform==='darwin'?'macos':'linux';
 const env={HOME:data,TALOS_CONFIG_DIR:join(data,'config'),TALOS_NO_GLOBAL_CONFIG:'1'},config=buildConfig({cwd:data,model:'fixture/m',env});
 const harness={providers,tools,config,env,fsRoots:[root],executionTarget:{kind:'ssh',host:'fixture-runtime',platform}} as unknown as Harness;
 const kingdomId='ssh-cwd-'+randomUUID(),dir=worktreeDir(kingdomId,'worker');
 t.after(async()=>{if(existsSync(dir))await removeWorktree(root,dir);await deleteBranch(root,vassalBranchName(kingdomId,'worker'));});
 const reports=await runKingdomWarm({harness,kingdomId,castles:[{slug:'worker',goal:'Inspect',cwd:join(root,'app'),isolation:'worktree'}],signal:new AbortController().signal,confirm:async()=>true});
 assert.equal(reports[0]!.ok,true,reports[0]!.error);assert.ok(system.includes(join(dir,'app')));assert.match(system,/via SSH \(fixture-runtime\)/);
});

test('untracked working directories are refused before worktree consent or filesystem mutations',async t=>{
 const root=repo(t);mkdirSync(join(root,'untracked'));
 let confirms=0;const config=buildConfig({cwd:root,env:{TALOS_NO_GLOBAL_CONFIG:'1'}});
 const harness={config,env:{TALOS_NO_GLOBAL_CONFIG:'1'},fsRoots:[]} as unknown as Harness;
 await assert.rejects(runKingdomWarm({harness,kingdomId:'untracked-'+randomUUID(),castles:[{slug:'worker',goal:'Inspect',cwd:join(root,'untracked'),isolation:'worktree'}],signal:new AbortController().signal,confirm:async()=>{confirms++;return true;}}),/assente/);
 assert.equal(confirms,0);assert.equal((await runGit(root,['worktree','list','--porcelain'])).stdout.split('\n').filter(line=>line.startsWith('worktree ')).length,1);
});

test('an isolated worker writes only in its copy, wherever the copy lives, and may still read the source',t=>{
 const root=repo(t),nested=join(root,'.copies','one');mkdirSync(nested,{recursive:true});
 const outside=mkdtempSync(join(tmpdir(),'agent-worktree-copy-'));t.after(()=>rmSync(outside,{recursive:true,force:true}));
 symlinkSync(root,join(outside,'back'));
 for(const copy of [nested,outside]){
  const access=isolatedFilePolicy(root,copy).access!;
  assert.doesNotThrow(()=>access(join(copy,'new','file.txt'),'write'));
  assert.doesNotThrow(()=>access(join(root,'root.txt'),'read'));
  assert.throws(()=>access(join(root,'root.txt'),'write'),/Collaboratore isolato/);
  assert.throws(()=>access(join(root,'new','file.txt'),'write'),/Collaboratore isolato/);
 }
 assert.throws(()=>isolatedFilePolicy(root,outside).access!(join(outside,'back','root.txt'),'write'),/Collaboratore isolato/);
 assert.throws(()=>isolatedFilePolicy(root,outside,{access:()=>{throw new Error('host');}}).access!(join(outside,'a'),'read'),/host/);
});
