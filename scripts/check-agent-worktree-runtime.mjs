import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,existsSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {runKingdomWarm} from '../dist/gobidgroup/kingdom.js';
import {runGit,worktreeDir,removeWorktree} from '../dist/gobidgroup/worktree.js';
import {buildConfig} from '../dist/core/config.js';
import {ProviderRegistry} from '../dist/providers/registry.js';
import {ToolRegistry} from '../dist/tools/registry.js';
import {builtinTools} from '../dist/tools/builtin.js';
const root=mkdtempSync(join(tmpdir(),'native-worktree-')),data=mkdtempSync(join(tmpdir(),'native-worktree-data-'));
const id='native-cwd-'+randomUUID(),dir=worktreeDir(id,'worker');
try{
 for(const args of [['init','-q','-b','main'],['config','user.email','fixture@example.test'],['config','user.name','Fixture']])execFileSync('git',args,{cwd:root});
 mkdirSync(join(root,'app'));writeFileSync(join(root,'app','base.txt'),'base');
 execFileSync('git',['add','.'],{cwd:root});execFileSync('git',['commit','-qm','base'],{cwd:root});
 const tools=new ToolRegistry();for(const tool of builtinTools)tools.register(tool);
 let calls=0;const providers=new ProviderRegistry();providers.register({id:'fixture',models:['m'],complete:async request=>{
  assert.ok(request.system.includes(join(dir,'app')));calls++;
  return calls===1?{text:'',stopReason:'tool_use',toolCalls:[{type:'tool_call',id:'write',name:'write_file',input:{path:'result.txt',content:'isolated'}}]}:{text:'Done',stopReason:'end',toolCalls:[]};
 }});
 const env={HOME:data,TALOS_CONFIG_DIR:join(data,'config'),TALOS_NO_GLOBAL_CONFIG:'1'},config=buildConfig({cwd:root,model:'fixture/m',env});
 const reports=await runKingdomWarm({harness:{tools,providers,env,config,fsRoots:[]},kingdomId:id,castles:[{slug:'worker',goal:'Write result',cwd:join(root,'app'),isolation:'worktree'}],signal:new AbortController().signal,confirm:async()=>true});
 assert.equal(reports[0].ok,true,reports[0].error);assert.equal(readFileSync(join(root,'app','result.txt'),'utf8'),'isolated');assert.equal(existsSync(join(root,'result.txt')),false);assert.equal((await runGit(root,['status','--porcelain'])).stdout,'');
 console.log('Native isolated agent directory, relative writes and Git integration OK');
}finally{if(existsSync(dir))await removeWorktree(root,dir);rmSync(root,{recursive:true,force:true});rmSync(data,{recursive:true,force:true});}
