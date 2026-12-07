import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {gzipSync} from 'node:zlib';
import {webFetchTool} from '../src/tools/builtin.js';
import {nodeHttpRequest} from '../src/tools/http-node-transport.js';
import type {ToolContext} from '../src/core/types.js';
async function fixture(t:any){
 const content='<html><body><h1>PAGE_START</h1>'+('A'.repeat(160000))+'<p>PAGE_END</p></body></html>';
 const server=createServer((req,res)=>{if(req.url==='/gzip'){res.setHeader('content-encoding','gzip');res.end(gzipSync(content));}else{res.setHeader('content-type','text/html');res.end(content);}});
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>{server.closeAllConnections();server.close();});
 const url='http://127.0.0.1:'+(server.address() as any).port;
 const ctx:ToolContext={cwd:process.cwd(),sessionId:'fetch-limit',signal:new AbortController().signal,confirm:async()=>true};
 return{url,ctx,content};
}
test('structured page fetch accepts more than 64 KB and honors max_chars independently',async t=>{
 const f=await fixture(t),result=await webFetchTool.handler({url:f.url,structured:true,max_chars:23000},f.ctx) as any;
 assert.notEqual(result.isError,true,result.output);assert.equal(result.structuredContent.text.length,23000);assert.equal(result.structuredContent.truncated,true);assert.equal(result.structuredContent.total_chars,f.content.length);
 const full=await webFetchTool.handler({url:f.url,structured:true,max_chars:200000},f.ctx) as any;assert.match(full.structuredContent.text,/PAGE_END/);
 const limited=await webFetchTool.handler({url:f.url,structured:true,max_response_bytes:64000,max_chars:23000},f.ctx) as any;assert.equal(limited.isError,true);assert.match(limited.output,/max_response_bytes/);
});
test('node transport bounds compressed and decompressed data with the selected limit',async t=>{
 const f=await fixture(t),url=new URL(f.url+'/gzip'),options={method:'GET',headers:new Headers(),signal:f.ctx.signal};
 await assert.rejects(nodeHttpRequest(url,options));
 const response=await nodeHttpRequest(url,{...options,maxResponseBytes:200000});assert.match(await response.text(),/PAGE_END/);
 await assert.rejects(nodeHttpRequest(url,{...options,maxResponseBytes:9000000}),/Limite/);
});
test('invalid download limits fail before a request is sent',async()=>{
 const ctx={cwd:process.cwd(),signal:new AbortController().signal,confirm:async()=>true} as ToolContext;
 for(const limit of [0,-1,Infinity,9000000,'200000']){
  const result=await webFetchTool.handler({url:'http://127.0.0.1:1',structured:true,max_response_bytes:limit},ctx) as any;assert.equal(result.isError,true);assert.match(result.output,/max_response_bytes/);
 }
});
