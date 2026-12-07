import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ToolRegistry} from '../src/tools/registry.js';
import {createToolExecutor} from '../src/core/tool-executor.js';
import {confirmWithHooks} from '../src/hooks/permission-request.js';
import {queuedConfirmation} from '../src/core/permission-queue.js';
import {renderPermissionPanel} from '../src/tui/permission-panel.js';
import {hookPermissionPrompt} from '../src/core/hook-permission-prompt.js';
import {plainText,terminalWidth} from '../src/tui/terminal-text.js';
import type {ConfirmOrigin,HookPermissionSource,ToolContext} from '../src/core/types.js';
import type {TuiTheme} from '../src/tui/branding.js';
const theme=new Proxy({},{get:()=> (text:string)=>text}) as TuiTheme;
const sources:HookPermissionSource[]=[{event:'PreToolUse',matcher:'Bash',source:'plugin:gobidgroup',reason:'Check the database permissions and verify the service after deployment.'}];
const call={type:'tool_call' as const,id:'bash',name:'bash',input:{command:'ssh example.test docker ps\ngit push origin HEAD:dev',description:'Check permissions and publish the three commits.'}};

test('classic hook asks before any effect, preserves source and reason, and confirms only once',async()=>{
 const tools=new ToolRegistry();let effects=0,asks=0,origin:ConfirmOrigin|undefined;
 tools.register({name:'bash',description:'Test',schema:{type:'object'},handler:async(_input,ctx)=>{assert.equal(asks,1);if(await ctx.confirm('bash','native command'))effects++;return 'done';}});
 const ctx:ToolContext={cwd:process.cwd(),tools,signal:new AbortController().signal,confirm:async(action,detail,_signal,metadata)=>{asks++;assert.equal(action,'hook_permission_request');assert.match(detail,/Check the database/);assert.match(detail,/plugin:gobidgroup/);origin=metadata;assert.equal(effects,0);return true;}};
 const result=await createToolExecutor(ctx,{before:async()=>({ask:true,permissionHooks:sources})})(call);
 assert.equal(result.isError,false);assert.equal(asks,1);assert.equal(effects,1);assert.equal(origin?.permission?.command,call.input.command);assert.equal(origin?.permission?.description,call.input.description);
});
test('read-only tools without a native confirm cannot silently bypass an explicit hook ask',async()=>{
 const tools=new ToolRegistry();let effects=0,asks=0;
 tools.register({name:'read_file',description:'Read',schema:{type:'object'},handler:async()=>{effects++;return 'private data';}});
 const result=await createToolExecutor({cwd:process.cwd(),tools,signal:new AbortController().signal,confirm:async()=>{asks++;return false;}},{before:async()=>({ask:true,reason:'Review before reading'})})({type:'tool_call',id:'read',name:'read_file',input:{path:'file'}});
 assert.equal(result.isError,true);assert.equal(asks,1);assert.equal(effects,0);
});
test('confirmation queues and PermissionRequest hooks preserve structured display metadata',async()=>{
 const origin:ConfirmOrigin={agent:'worker',action:'bash',permission:hookPermissionPrompt(call,sources)};
 let observed:ConfirmOrigin|undefined;
 const confirm:ToolContext['confirm']=async(_action,_detail,_signal,value)=>{observed=value;return true;};
 const signal=new AbortController().signal;
 assert.equal(await confirmWithHooks(undefined,(action,detail,sig,metadata)=>queuedConfirmation(confirm,action,detail,sig??signal,metadata),'hook_permission_request','details',signal,'session',origin),true);
 assert.deepEqual(observed,origin);
});
test('hook panel shows description, exact command, warning, source and native Yes/No choices',()=>{
 const prompt=hookPermissionPrompt(call,sources),options=[{label:'Yes',detail:''},{label:'No',detail:''}];
 const view=renderPermissionPanel({title:'Allow',command:'fallback',prompt,options,index:0,columns:100,rows:36,theme});
 const text=plainText(view.lines.join('\n'));assert.match(text,/Bash/);assert.match(text,/Check permissions and publish/);assert.match(text,/ssh example.test docker ps/);assert.match(text,/git push origin HEAD:dev/);assert.match(text,/PreToolUse:Bash/);assert.match(text,/Check the database permissions/);assert.match(text,/plugin:gobidgroup/);
 assert.ok(text.indexOf('ssh example.test')<text.indexOf('Check the database permissions'));
 for(const [index,option]of options.entries())assert.match(plainText(view.lines[view.optionRows[index]!]!),new RegExp(option.label));
 assert.doesNotMatch(text,/bypass|accept edits|Shift\+Tab/i);
});
test('hook panel stays inside small terminals and full details can scroll without losing choices',()=>{
 const prompt=hookPermissionPrompt({...call,input:{...call.input,command:Array.from({length:100},(_,i)=>'COMMAND_'+i).join('\n')}},sources);
 for(const rows of [12,18,30])for(const columns of [40,80]){
  const options=[{label:'Yes',detail:''},{label:'No',detail:''}];const view=renderPermissionPanel({title:'Allow',command:'',prompt,options,index:1,columns,rows,theme,details:true,offset:50});
  assert.ok(view.lines.length<=rows-1);assert.ok(view.maxOffset>0);assert.ok(view.lines.every(line=>terminalWidth(line)<=columns-1));
  for(const [index,option]of options.entries())assert.match(plainText(view.lines[view.optionRows[index]!]!),new RegExp(option.label));
 }
});

test('a rule changed to ask during hook confirmation still requires its own updated consent',async()=>{
 const tools=new ToolRegistry();let effects=0;let rule:'none'|'ask'='none';const asks:string[]=[];
 tools.register({name:'bash',description:'Command',schema:{type:'object'},handler:async()=>{effects++;return 'done';}});
 const result=await createToolExecutor({cwd:process.cwd(),tools,signal:new AbortController().signal,permissionDecision:()=>rule,confirm:async action=>{asks.push(action);if(action==='hook_permission_request'){rule='ask';return true;}return false;}},{before:async()=>({ask:true,permissionHooks:sources})})(call);
 assert.equal(result.isError,true);assert.equal(effects,0);assert.deepEqual(asks,['hook_permission_request','permission_rule_ask']);
});
test('real command hook reasons and plugin origin reach the host even in bypass mode',async t=>{
 const {mkdtempSync,rmSync}=await import('node:fs');const {join}=await import('node:path');const {tmpdir}=await import('node:os');
 const {ExtensionHost}=await import('../src/extensions/loader.js');const {bindCommandHook}=await import('../src/hooks/bind.js');const {normalizeHookSpec}=await import('../src/hooks/spec.js');
 const {runTurn}=await import('../src/core/agent.js');const {Session}=await import('../src/core/session.js');const {buildConfig}=await import('../src/core/config.js');
 const root=mkdtempSync(join(tmpdir(),'talos-hook-consent-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const env={TALOS_NO_GLOBAL_CONFIG:'1',TALOS_CONFIG_DIR:join(root,'config'),TALOS_COMPACTION:'0',TALOS_AUTO_TITLE:'0',TALOS_MAX_COMPLETION_REPAIRS:'0'};
 const config={...buildConfig({cwd:root,env}),permMode:'bypassPermissions' as const},session=Session.create(config.sessionDir,'owner'),tools=new ToolRegistry(),host=new ExtensionHost(tools,root),life=new AbortController();t.after(()=>life.abort());
 let effects=0,asks=0,turn=0;
 tools.register({name:'read_file',description:'Read',schema:{type:'object'},handler:async()=>{effects++;return 'observed';}});
 const hook=normalizeHookSpec({command:process.execPath,args:['-e',"console.log(JSON.stringify({hookSpecificOutput:{hookEventName:'PreToolUse',permissionDecision:'ask',permissionDecisionReason:'MANDATORY_REASON'}}))"]},'PreToolUse');
 await host.setBundle('fixture',api=>bindCommandHook(api,hook,{source:'plugin:fixture',root,data:root,cwd:root,env,options:{},signal:life.signal,context:()=>({session_id:session.id})}));
 await runTurn({config,session,tools,host,env,confirm:async(action,detail,_signal,origin)=>{asks++;assert.equal(effects,0);assert.equal(action,'hook_permission_request');assert.match(detail,/MANDATORY_REASON/);assert.equal(origin?.permission?.hooks[0]?.source,'plugin:fixture');return true;},provider:{id:'fake',models:[],complete:async()=>++turn===1?{text:'',stopReason:'tool_use',toolCalls:[{type:'tool_call',id:'read',name:'read_file',input:{path:'file'}}]}:{text:'Done',stopReason:'end',toolCalls:[]}}},'Read the file',()=>{},life.signal);
 assert.equal(asks,1);assert.equal(effects,1);await host.setBundle('fixture',null);
});

test('structured worker requests keep the asking agent visible in the permission title',()=>{
 const prompt={...hookPermissionPrompt(call,sources),agent:'worker-deploy'};
 const view=renderPermissionPanel({title:'Allow',command:'fallback',prompt,options:[{label:'Yes',detail:''},{label:'No',detail:''}],index:0,columns:100,rows:30,theme});
 assert.match(plainText(view.lines[0]!),/worker-deploy/);
});
