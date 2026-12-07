import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,existsSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {ExtensionHost} from '../dist/extensions/loader.js';
import {ToolRegistry} from '../dist/tools/registry.js';
import {builtinTools} from '../dist/tools/builtin.js';
import {ProviderRegistry} from '../dist/providers/registry.js';
import {buildConfig} from '../dist/core/config.js';
import {bindCommandHook} from '../dist/hooks/bind.js';
import {runKingdomWarm} from '../dist/gobidgroup/kingdom.js';
import {removeHookWorktree} from '../dist/gobidgroup/worktree-hooks.js';
import {worktreeDir} from '../dist/gobidgroup/worktree.js';
const root=mkdtempSync(join(tmpdir(),'native-custom-worktree-')),life=new AbortController();
const kingdomId='native-custom-'+randomUUID(),dir=worktreeDir(kingdomId,'worker');
try{
 mkdirSync(join(root,'app'));writeFileSync(join(root,'app','original.txt'),'source');
 const tools=new ToolRegistry();for(const tool of builtinTools)tools.register(tool);
 const host=new ExtensionHost(tools,root),providers=new ProviderRegistry();let calls=0;
 providers.register({id:'fixture',models:['m'],complete:async()=>++calls===1
  ?{text:'',stopReason:'tool_use',toolCalls:[{type:'tool_call',id:'write',name:'write_file',input:{path:'result.txt',content:'custom artifact'}}]}
  :{text:'Done',stopReason:'end',toolCalls:[]}});
 const command=`let input='';process.stdin.on('data',v=>input+=v);process.stdin.on('end',()=>{
  const e=JSON.parse(input),fs=require('node:fs'),path=require('node:path');
  if(e.hook_event_name==='WorktreeCreate'){fs.mkdirSync(path.join(e.worktree_path,'app'),{recursive:true});console.log(e.worktree_path);}
  else fs.rmSync(e.worktree_path,{recursive:true});});`;
 await host.setBundle('custom-backend',api=>{
  for(const event of ['WorktreeCreate','WorktreeRemove'])bindCommandHook(api,{event,matcher:'',command:process.execPath,args:['-e',command],timeout:5},
   {root,cwd:root,data:root,env:process.env,options:{},signal:life.signal,context:()=>({session_id:'native-custom'})});
 });
 const env={TALOS_NO_GLOBAL_CONFIG:'1',TALOS_CONFIG_DIR:join(root,'config')};
 const config=buildConfig({cwd:root,model:'fixture/m',env});
 const reports=await runKingdomWarm({harness:{providers,tools,host,config,env,fsRoots:[]},kingdomId,
  castles:[{slug:'worker',goal:'Write an artifact',cwd:join(root,'app'),isolation:'worktree'}],signal:life.signal,confirm:async()=>true});
 assert.equal(reports[0].ok,true,reports[0].error);assert.equal(reports[0].workspaceBackend,'hook');assert.equal(reports[0].branch,undefined);
 assert.equal(readFileSync(join(dir,'app','result.txt'),'utf8'),'custom artifact');assert.equal(existsSync(join(root,'app','result.txt')),false);
 assert.equal(reports[0].recovery.mergeRequired,false);assert.equal(existsSync(dir),true);
 const removed=await removeHookWorktree(root,dir,host,life.signal);assert.equal(removed.code,0,removed.stderr);assert.equal(existsSync(dir),false);
 console.log('Native non-Git WorktreeCreate/Remove command hooks, isolated worker and retained artifacts: OK');
}finally{life.abort();rmSync(dir,{recursive:true,force:true});rmSync(root,{recursive:true,force:true});}
