import {test} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,mkdtempSync,mkdirSync,readFileSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {WorkspaceWriteConsent} from '../src/core/workspace-write-consent.js';
import {runTurn} from '../src/core/agent.js';
import {buildConfig} from '../src/core/config.js';
import {Session} from '../src/core/session.js';
import {createToolRegistry} from '../src/core/bootstrap.js';
import {RewindStore} from '../src/core/rewind.js';
import {sessionScratchpad} from '../src/core/session-temp.js';
import type {AgentEvent,Provider,ToolContext} from '../src/core/types.js';
import {safeToolPath} from '../src/tools/builtin.js';
function fixture(t:{after(fn:()=>void):void}){
 const root=mkdtempSync(join(tmpdir(),'talos-write-consent-')),cwd=join(root,'workspace'),outside=join(root,'new-project');mkdirSync(cwd);
 t.after(()=>rmSync(root,{recursive:true,force:true}));return{root,cwd,outside};
}
for(const worker of [false,true])for(const mode of ['normal','bypassPermissions'] as const)test(`outside workspace writes in ${mode}, worker=${worker}: authorize, write and retain Rewind without repeated folder prompts`,async t=>{
 const f=fixture(t),env={TALOS_NO_GLOBAL_CONFIG:'1',TALOS_COMPACTION:'0',TALOS_CONFIG_DIR:join(f.root,'config'),TALOS_MAX_COMPLETION_REPAIRS:'0'};
 const config={...buildConfig({cwd:f.cwd,env}),permMode:mode},session=Session.create(config.sessionDir,'write'),tools=createToolRegistry({TALOS_TOOL_PROFILE:'standard'});
 let calls=0,folderAsks=0,commits=0;let roots:readonly string[]=[];
 const provider:Provider={id:'fake',models:[],complete:async request=>{
  if(++calls===1)return{text:'',stopReason:'tool_use',toolCalls:['a.txt','b.txt'].map((name,index)=>({type:'tool_call',id:'write-'+index,name:'write_file',input:{path:join(f.outside,name),content:'content '+name}}))};
  const results=request.messages.flatMap(message=>message.content).filter(part=>part.type==='tool_result');assert.equal(results.length,2);for(const result of results)assert.equal(result.isError,false,result.output);
  return{text:'File scritti.',stopReason:'end',toolCalls:[]};
 }};
 await runTurn({config,session,tools,provider,env,fsRoots:[],...(worker?{kingdom:{id:'test-team',self:'worker'},guardToolCall:(call:{name:string})=>{if(call.name==='permissions_manage')throw Error('not an agent tool');}}:{}),confirm:async(action,detail)=>{if(action==='permission_rule_ask'){folderAsks++;assert.match(detail,/Cartella da autorizzare/);assert.ok(detail.includes(f.outside));}return true;},
  permissionState:{sessionId:session.id,get:()=>({mode,roots}),commit:async next=>{commits++;roots=next.roots;}}},'Scrivi i due file richiesti',()=>{},new AbortController().signal);
 assert.equal(folderAsks,mode==='normal'?1:0);assert.equal(commits,1);assert.deepEqual(roots,[f.outside]);
 assert.equal(readFileSync(join(f.outside,'a.txt'),'utf8'),'content a.txt');assert.equal(readFileSync(join(f.outside,'b.txt'),'utf8'),'content b.txt');
 const checkpoints=new RewindStore(f.cwd,config.sessionDir,session.id,roots).list();assert.equal(Object.keys(checkpoints.at(-1)!.files).length,2);
});
test('denied folder access leaves new directories absent and coalesces repeated denied writes',async t=>{
 const f=fixture(t);let asks=0,grants=0;
 const scope=new WorkspaceWriteConsent({roots:()=>[f.cwd],check(){},approve:async()=>{asks++;return false;},grant:async()=>{grants++;}});
 const signal=new AbortController().signal;
 const results=await Promise.allSettled(['a','b'].map(name=>scope.ensure(join(f.outside,name),signal)));
 assert.ok(results.every(result=>result.status==='rejected'));assert.equal(asks,1);assert.equal(grants,0);assert.equal(existsSync(f.outside),false);
});
test('policy denial, cancellation and a symlink swap cannot create or authorize an outside directory',async t=>{
 const f=fixture(t),signal=new AbortController().signal;let asks=0;
 const forbidden=new WorkspaceWriteConsent({roots:()=>[f.cwd],check(){throw Error('host policy denied');},approve:async()=>{asks++;return true;},grant:async()=>{}});
 await assert.rejects(forbidden.ensure(join(f.outside,'a'),signal),/policy denied/);assert.equal(asks,0);assert.equal(existsSync(f.outside),false);
 const abort=new AbortController();const cancelled=new WorkspaceWriteConsent({roots:()=>[f.cwd],check(){},approve:async()=>{abort.abort();return true;},grant:async()=>{assert.fail('must not grant');}});
 await assert.rejects(cancelled.ensure(join(f.outside,'a'),abort.signal));assert.equal(existsSync(f.outside),false);
 const real=join(f.root,'real'),other=join(f.root,'other'),alias=join(f.root,'alias');mkdirSync(real);mkdirSync(other);symlinkSync(real,alias);
 const swapped=new WorkspaceWriteConsent({roots:()=>[f.cwd],check(){},approve:async()=>{rmSync(alias);symlinkSync(other,alias);return true;},grant:async()=>{assert.fail('changed target must not be granted');}});
 await assert.rejects(swapped.ensure(join(alias,'new','a'),signal),/cambiato/);assert.equal(existsSync(join(other,'new')),false);
});

test('approved outside folder is added to the real harness workspace and reused by the following turn',async t=>{
 const f=fixture(t),{bootstrap}=await import('../src/core/bootstrap.js');
 const env={TALOS_NO_GLOBAL_CONFIG:'1',TALOS_NO_SKILLS:'1',TALOS_COMPACTION:'0',TALOS_CONFIG_DIR:join(f.root,'config'),TALOS_COMPUTER_USE:'0',TALOS_BROWSER:'0',TALOS_MODELS_DEV:'0',OPENAI_API_KEY:'test'};
 const harness=await bootstrap({cwd:f.cwd,env,clientMode:'sdk'});t.after(()=>harness.dispose());let calls=0,asks=0;
 harness.providers.register({id:'fake',models:['m'],complete:async()=>++calls%2===1?{text:'',stopReason:'tool_use',toolCalls:[{type:'tool_call',name:'write_file',id:'file-'+calls,input:{path:join(f.outside,'file-'+calls),content:'written'}}]}:{text:'File scritto.',stopReason:'end',toolCalls:[]}});
 harness.setModel('fake/m');harness.config={...harness.config,permMode:'normal'};
 const confirm=async(action:string)=>{if(action==='permission_rule_ask')asks++;return true;};
 await runTurn(harness.deps(confirm),'Scrivi il file richiesto',()=>{},new AbortController().signal);
 assert.deepEqual(harness.fsRoots,[f.outside]);assert.equal(asks,1);
 await runTurn(harness.deps(confirm),'Scrivi il secondo file richiesto',()=>{},new AbortController().signal);
 assert.equal(asks,1);assert.equal(existsSync(join(f.outside,'file-1')),true);assert.equal(existsSync(join(f.outside,'file-3')),true);
});

for (const mode of ['normal','bypassPermissions'] as const) test(`outside image reads in ${mode} authorize the folder and return image media`,async t=>{
 const f=fixture(t);mkdirSync(f.outside);const image=join(f.outside,'screenshot.png');writeFileSync(image,Buffer.from('89504e470d0a1a0a','hex'));
 const env={TALOS_NO_GLOBAL_CONFIG:'1',TALOS_COMPACTION:'0',TALOS_CONFIG_DIR:join(f.root,'config'),TALOS_MAX_COMPLETION_REPAIRS:'0'};
 const config={...buildConfig({cwd:f.cwd,env}),permMode:mode},session=Session.create(config.sessionDir,'read'),tools=createToolRegistry({TALOS_TOOL_PROFILE:'standard'});
 let roots:readonly string[]=[];let asks=0,calls=0;
 const provider:Provider={id:'fake',models:[],complete:async request=>{
  if(++calls===1)return{text:'',stopReason:'tool_use',toolCalls:[{type:'tool_call',id:'image',name:'read_file',input:{path:image}}]};
  const result=request.messages.flatMap(m=>m.content).find(p=>p.type==='tool_result');assert.ok(result&&result.type==='tool_result');assert.equal(result.isError,false,result.output);assert.equal(result.media?.[0]?.mime,'image/png');
  return{text:'Screenshot letto.',stopReason:'end',toolCalls:[]};
 }};
 await runTurn({config,session,tools,provider,env,fsRoots:[],confirm:async(action,detail)=>{if(action==='permission_rule_ask'){asks++;assert.match(detail,/La lettura/);}return true;},permissionState:{sessionId:session.id,get:()=>({mode,roots}),commit:async next=>{roots=next.roots;}}},'Guarda lo screenshot',()=>{},new AbortController().signal);
 assert.equal(asks,mode==='normal'?1:0);assert.deepEqual(roots,[f.outside]);
});
test('outside read policy denial does not request or grant workspace access',async t=>{
 const f=fixture(t);mkdirSync(f.outside);const image=join(f.outside,'blocked.png');writeFileSync(image,'data');
 const scope=new WorkspaceWriteConsent({mode:'read',roots:()=>[f.cwd],check(){throw Error('host read denied');},approve:async()=>{assert.fail('no prompt');},grant:async()=>{assert.fail('no grant');}});
 await assert.rejects(scope.ensure(image,new AbortController().signal),/host read denied/);
});

for(const mode of ['normal','bypassPermissions'] as const)test(`shared filesystem entry points authorize outside paths in ${mode}, including nested tools`,async t=>{
 const f=fixture(t),env={TALOS_NO_GLOBAL_CONFIG:'1',TALOS_COMPACTION:'0',TALOS_CONFIG_DIR:join(f.root,'config'),TALOS_MAX_COMPLETION_REPAIRS:'0'};
 const config={...buildConfig({cwd:f.cwd,env}),permMode:mode},session=Session.create(config.sessionDir,'other-tools'),tools=createToolRegistry({TALOS_TOOL_PROFILE:'standard'});
 const {registerModServices}=await import('../src/tools/mod-services.js');const {ProviderRegistry}=await import('../src/providers/registry.js');
 registerModServices(tools,()=>new ProviderRegistry(),()=>config);
 const cases=[
  ['list_dir',(path:string)=>({path})],['glob',(path:string)=>({path,pattern:'*.ts'})],
  ['grep',(path:string)=>({path,pattern:'needle'})],['architecture_map',(path:string)=>({path})],
  ['file_activity',(path:string)=>({path})],['file_stat',(path:string)=>({path:join(path,'absent.txt')})],
  ['process_run',(path:string)=>({cwd:path,argv:['/bin/pwd']})],
  ['tool_invoke',(path:string)=>({name:'file_stat',args:{path:join(path,'sample.ts')}})],
 ] as const;
 for(let i=0;i<cases.length;i++){const path=join(f.root,'external-'+i);mkdirSync(path);writeFileSync(join(path,'sample.ts'),'export const needle = 1;');}
 let roots:readonly string[]=[];let asks=0,index=0;
 const provider:Provider={id:'fake',models:[],complete:async request=>{
  if(index>0){const results=request.messages.flatMap(m=>m.content).filter(p=>p.type==='tool_result');const result=results.at(-1)!;assert.ok(!result.isError,result.output);assert.doesNotMatch(result.output,/errore percorso|fuori dalle radici|non autorizzato/);}
  const entry=cases[index];if(!entry)return{text:'Done',stopReason:'end',toolCalls:[]};
  const path=join(f.root,'external-'+index++);return{text:'',stopReason:'tool_use',toolCalls:[{type:'tool_call',id:'access-'+index,name:entry[0],input:entry[1](path)}]};
 }};
 await runTurn({config,session,tools,provider,env,fsRoots:[],confirm:async(action)=>{if(action==='permission_rule_ask')asks++;return true;},permissionState:{sessionId:session.id,get:()=>({mode,roots}),commit:async next=>{roots=next.roots;}}},'Esamina le cartelle esterne richieste',()=>{},new AbortController().signal);
 assert.equal(asks,mode==='normal'?cases.length:0);assert.equal(roots.length,cases.length);
});

test('bypass shell cd authorizes the external frame directory before producing its receipt',async t=>{
 const f=fixture(t);mkdirSync(f.outside);
 const env={TALOS_NO_GLOBAL_CONFIG:'1',TALOS_COMPACTION:'0',TALOS_CONFIG_DIR:join(f.root,'config'),TALOS_MAX_COMPLETION_REPAIRS:'0'};
 const mode='bypassPermissions' as const,config={...buildConfig({cwd:f.cwd,env}),permMode:mode};
 const session=Session.create(config.sessionDir,'shell-cd'),tools=createToolRegistry({TALOS_TOOL_PROFILE:'standard'});
 let roots:readonly string[]=[];let calls=0;
 const provider:Provider={id:'fake',models:[],complete:async request=>{
  if(++calls===1)return{text:'',stopReason:'tool_use',toolCalls:[{type:'tool_call',id:'cd',name:'bash',input:{command:`cd '${f.outside}'`}}]};
  const result=request.messages.flatMap(m=>m.content).find(p=>p.type==='tool_result');
  assert.ok(result&&result.type==='tool_result');assert.equal(result.isError,false,result.output);
  assert.doesNotMatch(result.output,/fuori dalle cartelle autorizzate/);
  assert.ok(roots.includes(f.outside));
  return{text:'Done',stopReason:'end',toolCalls:[]};
 }};
 await runTurn({config,session,tools,provider,env,fsRoots:[],confirm:async action=>{assert.notEqual(action,'permission_rule_ask');return true;},permissionState:{sessionId:session.id,get:()=>({mode,roots}),commit:async next=>{roots=next.roots;}}},'Controlla i fotogrammi',()=>{},new AbortController().signal);
 assert.ok(roots.includes(f.outside));
});

for(const mode of ['normal','bypassPermissions'] as const)test(`invalid file arguments in ${mode} never authorize a directory or snapshot the workspace`,async t=>{
 const f=fixture(t),env={TALOS_NO_GLOBAL_CONFIG:'1',TALOS_COMPACTION:'0',TALOS_CONFIG_DIR:join(f.root,'config'),TALOS_MAX_COMPLETION_REPAIRS:'0'};
 const config={...buildConfig({cwd:f.cwd,env}),permMode:mode},session=Session.create(config.sessionDir,'invalid-file'),tools=createToolRegistry({TALOS_TOOL_PROFILE:'standard'});
 let calls=0,asks=0,grants=0;
 const inputs=[{}, {path:join(f.outside,'missing.txt')}, {path:join(f.outside,'edit.txt'),edits:[{}]}];
 const provider:Provider={id:'fake',models:[],complete:async request=>{
  if(calls>0){const result=request.messages.flatMap(m=>m.content).filter(p=>p.type==='tool_result').at(-1)!;
   assert.ok(result.type==='tool_result'&&result.isError);assert.match(result.output,/Input non valido/);assert.doesNotMatch(result.output,/è una cartella/);
  }
  const input=inputs[calls++];return input?{text:'',stopReason:'tool_use',toolCalls:[{type:'tool_call',id:'invalid-'+calls,name:calls===3?'edit_file':'write_file',input}]}:{text:'Done',stopReason:'end',toolCalls:[]};
 }};
 await runTurn({config,session,tools,provider,env,fsRoots:[],confirm:async()=>{asks++;return true;},authorizeDirectory:async()=>{grants++;}},'Scrivi il file',()=>{},new AbortController().signal);
 assert.equal(asks,0);assert.equal(grants,0);assert.ok(new RewindStore(f.cwd,config.sessionDir,session.id).list().every(checkpoint=>!Object.keys(checkpoint.files).length));assert.equal(existsSync(f.outside),false);
});

for(const mode of ['normal','bypassPermissions'] as const)test(`normalized file arguments in ${mode} authorize and snapshot the real target`,async t=>{
 const f=fixture(t),path=join(f.outside,'wrapped.txt'),env={TALOS_NO_GLOBAL_CONFIG:'1',TALOS_COMPACTION:'0',TALOS_CONFIG_DIR:join(f.root,'config'),TALOS_MAX_COMPLETION_REPAIRS:'0'};
 const config={...buildConfig({cwd:f.cwd,env}),permMode:mode},session=Session.create(config.sessionDir,'wrapped-file'),tools=createToolRegistry({TALOS_TOOL_PROFILE:'standard'});
 let calls=0,asks=0;let roots:readonly string[]=[];
 const provider:Provider={id:'fake',models:[],complete:async request=>{
  if(++calls===1)return{text:'',stopReason:'tool_use',toolCalls:[{type:'tool_call',id:'wrapped',name:'write_file',input:{args:{path,content:'written'}}}]};
  const result=request.messages.flatMap(m=>m.content).find(p=>p.type==='tool_result');assert.ok(result&&result.type==='tool_result');assert.equal(result.isError,false,result.output);
  return{text:'Done',stopReason:'end',toolCalls:[]};
 }};
 await runTurn({config,session,tools,provider,env,fsRoots:[],confirm:async action=>{if(action==='permission_rule_ask')asks++;return true;},permissionState:{sessionId:session.id,get:()=>({mode,roots}),commit:async next=>{roots=next.roots;}}},'Scrivi il file',()=>{},new AbortController().signal);
 assert.equal(readFileSync(path,'utf8'),'written');assert.deepEqual(new RewindStore(f.cwd,config.sessionDir,session.id).list().flatMap(checkpoint=>Object.values(checkpoint.files).map(file=>file.path)),[path]);assert.equal(asks,mode==='normal'?1:0);assert.ok(roots.includes(f.outside));
});

test('normalized write targets still respect an explicit host guard inside the workspace',async t=>{
 const f=fixture(t),path=join(f.cwd,'protected.txt');writeFileSync(path,'unchanged');
 const env={TALOS_NO_GLOBAL_CONFIG:'1',TALOS_COMPACTION:'0',TALOS_CONFIG_DIR:join(f.root,'config'),TALOS_MAX_COMPLETION_REPAIRS:'0'};
 const config={...buildConfig({cwd:f.cwd,env}),permMode:'bypassPermissions' as const},session=Session.create(config.sessionDir,'denied-normalized'),tools=createToolRegistry({TALOS_TOOL_PROFILE:'standard'});
 let calls=0;
 const provider:Provider={id:'fake',models:[],complete:async request=>{
  if(++calls===1)return{text:'',stopReason:'tool_use',toolCalls:[{type:'tool_call',id:'wrapped-denied',name:'write_file',input:{args:{path,content:'changed'}}}]};
  const result=request.messages.flatMap(m=>m.content).find(p=>p.type==='tool_result');assert.ok(result&&result.type==='tool_result');assert.equal(result.isError,true);assert.match(result.output,/host write denied/);
  return{text:'Blocked',stopReason:'end',toolCalls:[]};
 }};
 await runTurn({config,session,tools,provider,env,confirm:async()=>true,guardToolCall:call=>{if(call.name==='write_file'&&call.input.path===path)throw Error('host write denied');}},'Scrivi',()=>{},new AbortController().signal);
 assert.equal(readFileSync(path,'utf8'),'unchanged');
});

for(const mode of ['normal','bypassPermissions'] as const)for(const origin of ['permissions','startup','startup-only'] as const)test(`scratchpad writes in ${mode} (${origin} roots) pass Rewind without asking for a folder`,async t=>{
 const f=fixture(t),env={TALOS_NO_GLOBAL_CONFIG:'1',TALOS_COMPACTION:'0',TALOS_CONFIG_DIR:join(f.root,'config'),TALOS_MAX_COMPLETION_REPAIRS:'0',TALOS_TMPDIR:join(f.root,'tmp')};
 const config={...buildConfig({cwd:f.cwd,env}),permMode:mode},session=Session.create(config.sessionDir,'scratch-file'),tools=createToolRegistry({TALOS_TOOL_PROFILE:'standard'});
 const scratchpad=sessionScratchpad(env,config.sessionDir,session.id);assert.ok(scratchpad);const path=join(scratchpad,'nota.php');
 let calls=0,asks=0;const tmp=join(f.root,'tmp'),roots:readonly string[]=origin==='permissions'?[tmp]:[];
 const provider:Provider={id:'fake',models:[],complete:async request=>{
  if(++calls===1)return{text:'',stopReason:'tool_use',toolCalls:[{type:'tool_call',id:'scratch',name:'write_file',input:{path,content:'<?php echo 1;'}}]};
  const result=request.messages.flatMap(m=>m.content).find(p=>p.type==='tool_result');assert.ok(result&&result.type==='tool_result');assert.doesNotMatch(result.output,/Rewind/);
  if(origin!=='startup'){assert.equal(result.isError,false,result.output);assert.doesNotMatch(result.output,/fuori dalle radici/);}
  return{text:'Done',stopReason:'end',toolCalls:[]};
 }};
 await runTurn({config,session,tools,provider,env,fsRoots:origin==='permissions'?[]:[tmp],confirm:async action=>{if(action==='permission_rule_ask')asks++;return true;},...(origin==='startup-only'?{}:{permissionState:{sessionId:session.id,get:()=>({mode,roots}),commit:async()=>{}}})},'Scrivi nello scratchpad',()=>{},new AbortController().signal);
 assert.equal(asks,0);if(origin==='startup')return;
 assert.equal(readFileSync(path,'utf8'),'<?php echo 1;');
 assert.deepEqual(new RewindStore(f.cwd,config.sessionDir,session.id,[scratchpad]).list().flatMap(checkpoint=>Object.values(checkpoint.files).map(file=>file.path)),[path]);
});

test('fuori dalle radici consentite safeToolPath propone la cartella e riprova invece di fallire',async t=>{
  const f=fixture(t);mkdirSync(f.outside,{recursive:true});
  let roots:string[]=[];let asks=0;
  const scope=new WorkspaceWriteConsent({roots:()=>[f.cwd,f.outside],check:()=>{},approve:async()=>{asks++;return true;},grant:async directory=>{roots=[...roots,directory];}});
  const ctx={cwd:f.cwd,signal:new AbortController().signal,currentFsRoots:()=>roots,ensureFsAccess:(path:string,_mode:'read'|'write',signal:AbortSignal,revalidate:()=>void,force?:boolean)=>scope.ensure(path,signal,revalidate,force)} as unknown as ToolContext;
  const target=join(f.outside,'a.txt');
  assert.equal(await safeToolPath(ctx,target,'write'),target);assert.equal(asks,1);
  const refusing=new WorkspaceWriteConsent({roots:()=>[f.cwd,f.outside],check:()=>{},approve:async()=>false,grant:async()=>{}});
  const denied={...ctx,currentFsRoots:()=>[],ensureFsAccess:(path:string,_mode:'read'|'write',signal:AbortSignal,revalidate:()=>void,force?:boolean)=>refusing.ensure(path,signal,revalidate,force)} as unknown as ToolContext;
  await assert.rejects(safeToolPath(denied,target,'write'),/rifiutato/);
});
