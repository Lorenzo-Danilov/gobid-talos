import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createRequire} from 'node:module';
import {runWslPowerShell,WSL_POWERSHELL_LAUNCHER,isWsl,wslComputerStatus} from '../src/tools/computer-wsl.js';
import {registerComputerUse,type ComputerUseModule} from '../src/tools/computer-use.js';
import {ToolRegistry} from '../src/tools/registry.js';
import {normalizeMcpToolResult} from '../src/mcp/protocol.js';
import type {ToolContext} from '../src/core/types.js';
function fixture(t:{after(fn:()=>void):void}) {
 const root=mkdtempSync(join(tmpdir(),'talos-wsl-')),executable=join(root,'powershell.exe');
 writeFileSync(executable,`#!/usr/bin/env node\nlet input='';process.stdin.setEncoding('utf8');process.stdin.on('data',chunk=>input+=chunk);process.stdin.on('end',()=>{const p=JSON.parse(input);if(p.script==='wait'){setInterval(()=>{},1000);return;}if(p.script==='overflow'){process.stdout.write('x'.repeat(30000));return;}if(p.script==='error'){process.stderr.write('native error');process.exitCode=1;return;}process.stdout.write(JSON.stringify({script:p.script,input:p.input,args:process.argv.slice(2)}));});`,{mode:0o700});
 t.after(()=>rmSync(root,{recursive:true,force:true}));
 return{env:{...process.env,WSL_DISTRO_NAME:'Fixture',TALOS_WINDOWS_POWERSHELL:executable,TALOS_COMPUTER_HOST:'0'},root};
}
test('WSL runner transports long trusted programs and Unicode payload independently of command-line encoding',async t=>{
 const f=fixture(t),script='# '+ 'a'.repeat(40000)+'\ntrusted program',input='città € $(do not execute); \' "';
 const result=await runWslPowerShell(script,{input},undefined,f.env);assert.equal(result.ok,true,result.error);
 const packet=JSON.parse(result.output!);assert.equal(packet.script,script);assert.equal(packet.input,input);
 assert.equal(Buffer.from(packet.args.at(-1),'base64').toString('utf16le'),WSL_POWERSHELL_LAUNCHER);
 assert.ok(packet.args.join(' ').length<4000);assert.ok(!packet.args.includes(input));
});
test('WSL runner returns explicit cancellation, timeout, overflow, missing runtime and native failures',async t=>{
 const f=fixture(t);
 assert.match((await runWslPowerShell('wait',{timeoutMs:100},undefined,f.env)).error!,/timeout/);
 assert.match((await runWslPowerShell('overflow',{maxOutput:24000},undefined,f.env)).error!,/limite/);
 assert.match((await runWslPowerShell('error',{},undefined,f.env)).error!,/native error/);
 const abort=new AbortController();const pending=runWslPowerShell('wait',{},abort.signal,f.env);abort.abort();assert.match((await pending).error!,/interrotto/);
 assert.equal((await runWslPowerShell('nothing',{},undefined,{TALOS_WINDOWS_POWERSHELL:join(f.root,'missing')})).ok,false);
});
test('Windows PowerShell transport overrides are isolated across concurrent native adapter calls',async()=>{
 const require=createRequire(import.meta.url),native=require('../src/vendor/computer-use/computer-scripts.js');
 const results=await Promise.all(['one','two'].map(owner=>native.withPowerShellRunner(async(script:string,options:{input:string})=>({ok:true,output:owner+':'+options.input}),async()=>{await new Promise(resolve=>setImmediate(resolve));return native.runPowerShell('trusted',{input:owner});})));
 assert.deepEqual(results.map(result=>result.output),['one:one','two:two']);
});
test('WSL uses the bundled Windows toolchain and retains desktop consent, per-call cancellation and remote gates',async()=>{
 const tools=new ToolRegistry();let runs=0;const seen:AbortSignal[]=[];
 registerComputerUse(tools,{WSL_DISTRO_NAME:'Fixture'}, {platform:'linux',runWindows:async(_script,_options,signal)=>{runs++;seen.push(signal!);return{ok:true,output:'[]'};}});
 assert.ok(tools.get('computer_inspect'));assert.ok(tools.get('computer_attach'));assert.equal(tools.get('computer_control'),undefined);
 const signal=new AbortController().signal;
 const ctx:ToolContext={cwd:tmpdir(),signal,sessionId:'wsl-test',confirm:async()=>true};
 const tool=tools.get('computer_processes')!;
 assert.equal(normalizeMcpToolResult(await tool.handler({},ctx)).isError,true);assert.equal(runs,0);
 const authorized={...ctx,ask:async()=> 'Consenti accesso al desktop'};
 await tool.handler({},authorized);assert.ok(runs>0);assert.ok(seen.every(value=>value===signal));
 const before=runs;
 await tool.handler({}, {...authorized,signal:AbortSignal.abort()});await tool.handler({}, {...authorized,executionTarget:{kind:'ssh',host:'example',platform:'linux'}});assert.equal(runs,before);
});
test('WSL Linux backend remains an explicit opt-in and missing transport modules cannot run native fallback',()=>{
 const tools=new ToolRegistry();registerComputerUse(tools,{WSL_DISTRO_NAME:'Fixture',TALOS_COMPUTER_BACKEND:'linux'},{platform:'linux'});
 assert.equal(tools.get('computer_inspect'),undefined);assert.ok(tools.get('computer_status'));
 const fake:ComputerUseModule={computerUseTools:()=>[]};assert.throws(()=>registerComputerUse(new ToolRegistry(),{WSL_DISTRO_NAME:'Fixture'},{platform:'linux',load:()=>fake}),/trasporto/);
 assert.equal(isWsl({WSL_INTEROP:'fixture'},'linux'),true);assert.equal(isWsl({WSL_INTEROP:'fixture'},'darwin'),false);
 assert.equal(wslComputerStatus({TALOS_WINDOWS_POWERSHELL:'/missing'}).availableSession,false);
});

test('WSL explorer paths translate mounted drives and Linux files without losing Windows paths',async()=>{
 const {windowsPathFromWsl}=await import('../src/tools/computer-wsl.js');
 assert.equal(windowsPathFromWsl('/mnt/c/Users/Test Folder',{}),'C:\\Users\\Test Folder');
 assert.equal(windowsPathFromWsl('/mnt/d/',{}),'D:\\');
 assert.equal(windowsPathFromWsl('/home/demo/project',{WSL_DISTRO_NAME:'Ubuntu'}),'\\\\wsl.localhost\\Ubuntu\\home\\demo\\project');
 assert.equal(windowsPathFromWsl('C:\\Windows',{}),'C:\\Windows');
 assert.throws(()=>windowsPathFromWsl('/home/demo',{}),/WSL_DISTRO_NAME/);
});

test('WSL native UI inspection, Explorer validation and installed apps use Windows transport rather than Linux filesystem paths',async()=>{
 const native=createRequire(import.meta.url)('../src/vendor/computer-use/computer-scripts.js');
 const calls:{script:string;input?:string}[]=[];
 await native.withPowerShellRunner(async(script:string,options:{input?:string})=>{
  calls.push({script,input:options.input});
  if(script.includes('Get-StartApps'))return{ok:true,output:JSON.stringify([{Name:'Notepad',AppID:'Fixture.Notepad'}])};
  if(script.includes('Test-Path -LiteralPath'))return{ok:true,output:JSON.stringify({ok:true,path:'C:\\Fixture'})};
  return{ok:true,output:'[]'};
 },async()=>{
  const tree=await native.defaultUiElements({windowId:'123',interactiveOnly:true});assert.equal(tree.ok,true);
  const folder=await native.defaultOpenPath({path:'C:\\Fixture'});assert.equal(folder.ok,true);
  const apps=await native.defaultStartMenuApps();assert.equal(apps[0].path,'shell:AppsFolder\\Fixture.Notepad');
 });
 assert.equal(calls[0]?.input,'123+interactive');assert.match(calls[0]!.script,/AutomationElement/);
 assert.equal(JSON.parse(calls[1]!.input!).path,'C:\\Fixture');assert.equal(calls.length,3);
});

test('WSL transport failures cannot masquerade as an empty successful desktop inventory',async()=>{
 const tools=new ToolRegistry();registerComputerUse(tools,{WSL_DISTRO_NAME:'Fixture',TALOS_COMPUTER_USE_CONSENT:'session'},
  {platform:'linux',runWindows:async()=>({ok:false,error:'Interop unavailable'})});
 const result=normalizeMcpToolResult(await tools.get('computer_processes')!.handler({}, {cwd:tmpdir(),signal:new AbortController().signal,confirm:async()=>true}));
 assert.equal(result.isError,true);assert.match(JSON.stringify(result),/Interop unavailable/);
});
