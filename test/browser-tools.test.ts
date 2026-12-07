import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {registerBrowserTools} from '../src/tools/browser.js';
import {BrowserRuntime,browserUrl,type BrowserModule,type BrowserContext,type BrowserPage,type BrowserElement} from '../src/tools/browser-runtime.js';
import {ToolRegistry} from '../src/tools/registry.js';
import {createToolRegistry} from '../src/core/bootstrap.js';
import {createToolExecutor} from '../src/core/tool-executor.js';
import {disposeProgramKernels} from '../src/tools/program.js';
import type {ToolContext} from '../src/core/types.js';
after(disposeProgramKernels);
function driver(){
 let launches=0,closed=0,filled='',clicked=0,disposed=0;
 const handle:BrowserElement={evaluate:async()=>({role:'button',name:'Continue'}),click:async()=>{clicked++;},fill:async text=>{filled=text;},press:async()=>{},dispose:async()=>{disposed++;}};
 const page:BrowserPage={goto:async()=>{},url:()=> 'https://example.com/',title:async()=> 'Example',
  locator:()=>({evaluate:async()=> 'Site text',count:async()=>1,nth:()=>({elementHandle:async()=>handle})}),keyboard:{press:async()=>{}},setViewportSize:async()=>{},screenshot:async()=>Buffer.from('png'),on(){}};
 const module:BrowserModule={chromium:{launch:async()=>{launches++;return{newContext:async()=>({newPage:async()=>page,close:async()=>{closed++;},on(){}} satisfies BrowserContext),close:async()=>{}};}}};
 return{module,page,stats:()=>({launches,closed,filled,clicked,disposed})};
}
const ctx=(tools:ToolRegistry,extra:Partial<ToolContext>={}):ToolContext=>({cwd:process.cwd(),sessionId:'one',tools,signal:new AbortController().signal,confirm:async()=>true,...extra});
function fixture(t:{after(fn:()=>unknown):void},compact=false){const d=driver(),tools=compact?createToolRegistry({}):new ToolRegistry();const runtime=registerBrowserTools(tools,{},()=>d.module)!;t.after(()=>runtime.close());
 const invoke=async(name:string,input:Record<string,unknown>,extra:Partial<ToolContext>={})=>{
  const result=await tools.get(name)!.handler(input,ctx(tools,extra));assert.ok(result&&typeof result==='object'&&'output' in result);return result as {output:string;isError?:boolean;media?:unknown[]};};
 return{d,tools,runtime,invoke};}

test('browser launch is lazy, consent precedes loading and non-http navigation is rejected',async t=>{
 const f=fixture(t);assert.equal(f.d.stats().launches,0);
 assert.equal((await f.invoke('browser_open',{url:'https://example.com'},{confirm:async()=>false})).isError,true);
 assert.equal((await f.invoke('browser_open',{url:'file:///etc/passwd'})).isError,true);assert.equal(f.d.stats().launches,0);
 for(const url of ['javascript:alert(1)','data:text/html,hi','https://user:password@example.com'])assert.throws(()=>browserUrl(url));
});
test('browser pages belong to the caller session and references expire after actions and reads',async t=>{
 const f=fixture(t),opened=JSON.parse((await f.invoke('browser_open',{url:'https://example.com'})).output);
 assert.equal(opened.untrusted,true);assert.equal(opened.elements.length,1);
 const input={pageId:opened.pageId,ref:opened.elements[0].ref};
 assert.equal((await f.invoke('browser_click',input,{sessionId:'other'})).isError,true);
 assert.notEqual((await f.invoke('browser_type',{...input,text:'hello'})).isError,true);assert.equal(f.d.stats().filled,'hello');
 assert.equal((await f.invoke('browser_click',input)).isError,true);
 const read=JSON.parse((await f.invoke('browser_read',{pageId:opened.pageId})).output);
 assert.notEqual((await f.invoke('browser_click',{pageId:opened.pageId,ref:read.elements[0].ref})).isError,true);assert.equal(f.d.stats().clicked,1);
 const image=await f.invoke('browser_screenshot',{pageId:opened.pageId});assert.equal(image.media?.length,1);
 await f.invoke('browser_close',{pageId:opened.pageId});assert.equal((await f.invoke('browser_read',{pageId:opened.pageId})).isError,true);assert.equal(f.d.stats().closed,1);
});
test('browser excludes configured tools and refuses remote and cancelled calls before launch',async t=>{
 const f=fixture(t);
 assert.equal((await f.invoke('browser_open',{url:'https://example.com'},{signal:AbortSignal.abort()})).isError,true);
 assert.equal((await f.invoke('browser_open',{url:'https://example.com'},{executionTarget:{kind:'ssh',host:'example',platform:'linux'}})).isError,true);
 assert.equal(f.d.stats().launches,0);
 const registry=new ToolRegistry(),runtime=registerBrowserTools(registry,{TALOS_EXCLUDE_TOOLS:'browser_open'},()=>f.d.module)!;t.after(()=>runtime.close());assert.equal(registry.get('browser_open'),undefined);
});
test('browser is callable through compact execute and the persistent program runtime',async t=>{
 const f=fixture(t,true),exec=createToolExecutor(ctx(f.tools));
 const call=(name:string,input:Record<string,unknown>)=>exec({type:'tool_call',id:crypto.randomUUID(),name,input});
 const resolved=JSON.parse((await call('resolve',{capabilities:['browser.navigate'],schema_budget:3000})).output);assert.equal(resolved.status,'ready');assert.equal(resolved.contracts[0].name,'browser_open');
 const opened=await call('execute',{mode:'call',revision:f.tools.revision,tool:'browser_open',args:{url:'https://example.com'}});assert.equal(opened.isError,false);assert.match(opened.output,/page1/);
 const program=await call('execute',{mode:'program',revision:f.tools.revision,code:'const page=JSON.parse(await tools.browser_read({pageId:"page1"})); return {title:page.title,elements:page.elements.length};'});
 assert.equal(program.isError,false,program.output);assert.match(program.output,/Example/);
});
test('browser runtime bounds pages and closes resources after pending launch is cancelled',async()=>{
 const d=driver();let release!:(value:Awaited<ReturnType<BrowserModule['chromium']['launch']>>)=>void;
 const waiting=new Promise<Awaited<ReturnType<BrowserModule['chromium']['launch']>>>(resolve=>{release=resolve;});
 const runtime=new BrowserRuntime({},()=>({chromium:{launch:()=>waiting}}));
 const abort=new AbortController();const operation=runtime.perform('one',abort.signal,()=>runtime.open('one',{url:'https://example.com'},abort.signal));
 await new Promise(resolve=>setImmediate(resolve));abort.abort();release(await d.module.chromium.launch({}));
 await assert.rejects(operation);await runtime.close();assert.equal(d.stats().closed,0);
});

test('browser enforces a page limit and shutdown closes all remaining contexts',async t=>{
 const f=fixture(t);
 for(let index=0;index<8;index++)assert.notEqual((await f.invoke('browser_open',{url:'https://example.com',forceNew:true})).isError,true);
 const ninth=await f.invoke('browser_open',{url:'https://example.com',forceNew:true});assert.equal(ninth.isError,true);assert.match(ninth.output,/8 pagine/);
 await f.runtime.close();assert.equal(f.d.stats().closed,8);
 assert.equal((await f.invoke('browser_open',{url:'https://example.com'})).isError,true);
});
test('browser registration respects opt-out and existing host tools',()=>{
 const tools=new ToolRegistry();assert.equal(registerBrowserTools(tools,{TALOS_BROWSER:'0'}),undefined);assert.deepEqual(tools.names(),[]);
});

test('responsive screenshots reach the model through execute and invalidate old element refs',async t=>{
 const f=fixture(t,true);let size:unknown;
 f.d.page.setViewportSize=async value=>{size=value;};
 const opened=JSON.parse((await f.invoke('browser_open',{url:'http://localhost:3000'})).output);
 const exec=createToolExecutor(ctx(f.tools));
 const image=await exec({type:'tool_call',id:'screenshot',name:'execute',input:{mode:'call',revision:f.tools.revision,tool:'browser_screenshot',args:{pageId:opened.pageId,width:390,height:844}}});
 assert.equal(image.isError,false,image.output);assert.deepEqual(size,{width:390,height:844});
 assert.equal(image.media?.[0]?.mime,'image/png');assert.ok(image.media?.[0]?.data);
 assert.equal((await f.invoke('browser_click',{pageId:opened.pageId,ref:opened.elements[0].ref})).isError,true);
 for(const dimensions of [{width:390},{width:0,height:844},{width:2560,height:1600}]) {
   assert.equal((await f.invoke('browser_screenshot',{pageId:opened.pageId,...dimensions})).isError,true);
 }
});
