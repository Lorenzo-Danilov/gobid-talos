import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync,rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createServer } from 'node:http';
import { ToolRegistry } from '../src/tools/registry.js';
import { builtinTools } from '../src/tools/builtin.js';
import { invokeToolCall } from '../src/core/tool-executor.js';

test('structured process results preserve stdout, stderr and nonzero status without changing ordinary shell output',async t=>{
 const cwd=mkdtempSync(join(tmpdir(),'mod-io-'));t.after(()=>rmSync(cwd,{recursive:true,force:true}));const tools=new ToolRegistry();
 for(const tool of builtinTools)tools.register(tool);
 const ctx={cwd,tools,signal:new AbortController().signal,confirm:async()=>true};
 const result=await invokeToolCall({type:'tool_call',name:'bash',id:'structured',input:{command:'printf out; printf err >&2; exit 3',shell:'sh',structured:true}},ctx);
 assert.equal(result.isError,true);assert.equal(result.structuredContent?.stdout,'out');assert.equal(result.structuredContent?.stderr,'err');assert.equal(result.structuredContent?.exitCode,3);
 const ordinary=await invokeToolCall({type:'tool_call',name:'bash',id:'plain',input:{command:'printf ordinary',shell:'sh'}},ctx);
 assert.equal(ordinary.output,'ordinary');assert.equal(ordinary.structuredContent,undefined);
});

test('structured HTTP returns the original body and status even for errors, while normal fetch retains readable text',async t=>{
 const server=createServer((req,res)=>{res.statusCode=req.url==='/error'?503:200;res.setHeader('Content-Type','text/html');res.end('<b>original</b>')});
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>{server.closeAllConnections();server.close()});
 const tools=new ToolRegistry();for(const tool of builtinTools)tools.register(tool);
 const invoke=(path:string,structured:boolean)=>invokeToolCall({type:'tool_call',name:'web_fetch',id:'http',input:{url:`http://127.0.0.1:${(server.address() as {port:number}).port}${path}`,structured}},{cwd:process.cwd(),tools,signal:new AbortController().signal,confirm:async()=>true});
 const response=await invoke('/error',true);assert.equal(response.isError,false);assert.equal(response.structuredContent?.ok,false);assert.equal(response.structuredContent?.status,503);assert.equal(response.structuredContent?.text,'<b>original</b>');
 const ordinary=await invoke('/ok',false);assert.equal(ordinary.isError,false);assert.match(ordinary.output,/original/);assert.doesNotMatch(ordinary.output,/<b>/);
});

test('HTTP request options preserve body, require mutation consent and strip secrets across origins', async t => {
 const received: { method: string; body: string; auth?: string; custom?: string }[] = [];
 const target = createServer((req,res) => { let body=''; req.on('data', chunk => {body+=chunk}); req.on('end',()=>{received.push({method:req.method!,body,auth:req.headers.authorization,custom:req.headers['x-private'] as string|undefined});res.end('accepted')}) });
 await new Promise<void>(resolve=>target.listen(0,'127.0.0.1',resolve));
 const destination=`http://127.0.0.1:${(target.address() as {port:number}).port}/target`;
 const redirect=createServer((_req,res)=>{res.writeHead(307,{location:destination});res.end()});
 await new Promise<void>(resolve=>redirect.listen(0,'127.0.0.1',resolve));
 t.after(()=>{for(const server of [target,redirect]){server.closeAllConnections();server.close()}});
 const tools=new ToolRegistry();for(const tool of builtinTools)tools.register(tool);
 const url=`http://127.0.0.1:${(redirect.address() as {port:number}).port}/redirect`;
 const confirmations:string[]=[];
 const invoke=(input:Record<string,unknown>,approve=true)=>invokeToolCall({type:'tool_call',name:'web_fetch',id:'options',input:{structured:true,...input}},
  {cwd:process.cwd(),tools,signal:new AbortController().signal,confirm:async(action)=>{confirmations.push(action);return approve}});
 const denied=await invoke({url:destination,method:'POST',body:'private'},false);
 assert.equal(denied.isError,true);assert.equal(received.length,0);
 const allowed=await invoke({url,method:'POST',body:'payload',headers:{Authorization:'Bearer private','X-Private':'secret','Content-Type':'text/plain'}});
 assert.equal(allowed.isError,false,allowed.output);
 assert.deepEqual(received,[{method:'POST',body:'payload',auth:undefined,custom:undefined}]);
 assert.ok(confirmations.includes('permission_rule_ask'));
 const invalid=await invoke({url:destination,method:'GET',body:'forbidden'});
 assert.equal(invalid.isError,true);assert.equal(received.length,1);
 const { guardPermissionMode }=await import('../src/core/permission-policy.js');
 assert.throws(()=>guardPermissionMode('plan',{type:'tool_call',name:'web_fetch',id:'plan',input:{url:destination,method:'DELETE'}}),/Plan/);
 let mode:'normal'|'plan'='normal';
 const switched=await invokeToolCall({type:'tool_call',name:'web_fetch',id:'http-mode',input:{url:destination,method:'POST',body:'blocked',structured:true}},
  {cwd:process.cwd(),tools,signal:new AbortController().signal,confirm:async()=>{mode='plan';return true},guardToolCall:call=>guardPermissionMode(mode,call)});
 assert.equal(switched.isError,true);assert.match(switched.output,/Plan/);assert.equal(received.length,1);
});
