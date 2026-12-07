import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer, type IncomingMessage, type ServerResponse} from 'node:http';
import {clearWebFetchCache, webFetchTool} from '../src/tools/builtin.js';
import {decodeEntities, htmlToText, pageText} from '../src/tools/html-text.js';
import {decodeBody} from '../src/core/bounded-response.js';
import type {ToolCallPart, ToolContext, ToolResultPart} from '../src/core/types.js';

async function serve(t:any,handler:(req:IncomingMessage,res:ServerResponse)=>void){
 const server=createServer(handler);
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>{server.closeAllConnections();server.close();clearWebFetchCache();});
 return 'http://127.0.0.1:'+(server.address() as any).port;
}
const context=(extra:Partial<ToolContext>={}):ToolContext=>({cwd:process.cwd(),sessionId:'fetch-efficiency',signal:new AbortController().signal,confirm:async()=>true,...extra});
const output=(result:unknown)=>typeof result==='string'?result:(result as any).output as string;
const article='<p>'+'Contenuto utile della documentazione. '.repeat(20)+'</p>';
const page='<!doctype html><html><head><title>T</title><script>var x="<nav>";</script></head><body>'+
 '<nav><ul><li>Home</li><li>MENU_VOCE</li></ul></nav><main><h1>Titolo</h1>'+article+'<aside>BARRA_LATERALE</aside></main><footer>PIE_DI_PAGINA</footer></body></html>';

test('entities decode in one pass, numeric and named, without double decoding',()=>{
 assert.equal(decodeEntities('&amp;lt;b&amp;gt;'),'&lt;b&gt;');
 assert.equal(decodeEntities('l&#8217;app &hellip; &#x2014; &eacute; &unknown; &#0;'),'l’app … — é &unknown; \uFFFD');
 assert.equal(htmlToText('<p>a &amp;lt; b</p>'),'a &lt; b');
});

test('html conversion stays linear on unclosed tags and keeps structure',()=>{
 const broken='<script>'.repeat(1)+'x'.repeat(10)+'<div>'+'<nav>'.repeat(20000)+'<!--'+'<a'.repeat(20000);
 const started=performance.now();htmlToText('<p>ok</p>'+'<nav>'.repeat(20000)+'<a'.repeat(20000)+'<!--');pageText(broken);
 assert.ok(performance.now()-started<1500,'conversione troppo lenta su HTML rotto');
 assert.equal(htmlToText('<ul><li>uno</li><li>due</li></ul><p>fine<br>riga</p>'),'- uno\n- due\nfine\nriga');
 assert.equal(htmlToText('<style>p{}</style><SCRIPT>alert(1)</SCRIPT><p>testo</p>'),'testo');
});

test('main content drops navigation, sidebars and footer, full=true keeps them',()=>{
 const main=pageText(page);assert.equal(main.extracted,true);
 assert.match(main.text,/Titolo/);assert.match(main.text,/Contenuto utile/);
 for(const noise of [/MENU_VOCE/,/BARRA_LATERALE/,/PIE_DI_PAGINA/,/var x/])assert.doesNotMatch(main.text,noise);
 const full=pageText(page,true);assert.equal(full.extracted,false);assert.match(full.text,/MENU_VOCE/);assert.match(full.text,/PIE_DI_PAGINA/);
 const tiny=pageText('<main>x</main><div>'+'testo fuori dal main '.repeat(50)+'</div>');assert.equal(tiny.extracted,false);assert.match(tiny.text,/fuori dal main/);
});

test('charset comes from Content-Type, then from meta, then UTF-8',async t=>{
 const latin1=Buffer.from('<p>perch\xe9 cos\xec</p>','latin1');
 assert.equal(decodeBody(latin1,'text/html; charset=ISO-8859-1'),'<p>perché così</p>');
 const meta=Buffer.concat([Buffer.from('<html><head><meta charset="windows-1252"></head><body>','latin1'),Buffer.from([0x93,0x63,0x69,0x61,0x6f,0x94])]);
 assert.match(decodeBody(meta,'text/html'),/“ciao”/);
 assert.equal(decodeBody(Buffer.from('caffè'),'text/plain; charset=bogus-label'),'caffè');
 const url=await serve(t,(_req,res)=>{res.setHeader('content-type','text/html; charset=iso-8859-1');res.end(latin1);});
 assert.match(output(await webFetchTool.handler({url},context())),/perché così/);
});

test('simple fetch checks every redirect with the permission rules',async t=>{
 const url=await serve(t,(req,res)=>{if(req.url==='/start'){res.statusCode=302;res.setHeader('location','/target');res.end();}else{res.setHeader('content-type','text/html');res.end('<p>destinazione</p>');}});
 const seen:string[]=[];
 const allowed=await webFetchTool.handler({url:url+'/start'},context({permissionDecision:(call:ToolCallPart)=>{seen.push(String(call.input.url));return 'allow';}}));
 assert.match(output(allowed),/destinazione/);assert.deepEqual(seen,[url+'/target']);
 const denied=await webFetchTool.handler({url:url+'/start'},context({permissionDecision:()=>'deny'})) as any;
 assert.equal(denied.isError,true);assert.match(denied.output,/Redirect HTTP negato/);
});

test('same URL is served from the session cache, redirects and errors are not cached',async t=>{
 let hits=0;
 const url=await serve(t,(req,res)=>{hits++;if(req.url==='/missing'){res.statusCode=404;res.end();return;}res.setHeader('content-type','text/html');res.end('<p>pagina '+hits+'</p>');});
 const first=output(await webFetchTool.handler({url:url+'/doc'},context()));
 const second=output(await webFetchTool.handler({url:url+'/doc'},context()));
 assert.equal(hits,1);assert.match(first,/pagina 1/);assert.match(second,/pagina 1/);assert.match(second,/dalla cache/);
 await webFetchTool.handler({url:url+'/missing'},context());await webFetchTool.handler({url:url+'/missing'},context());
 assert.equal(hits,3);
});

test('prompt sends the main content to a small model and returns only its answer',async t=>{
 const url=await serve(t,(_req,res)=>{res.setHeader('content-type','text/html');res.end(page);});
 const calls:ToolCallPart[]=[];
 const answer=(text:string):ToolResultPart=>({type:'tool_result',callId:'x',output:JSON.stringify({isAnswered:true,text,model:'anthropic/claude-haiku'}),isError:false} as ToolResultPart);
 const ctx=context({invokeTool:async(call:ToolCallPart)=>{calls.push(call);return answer('La versione è 1.2.3');}});
 const result=output(await webFetchTool.handler({url,prompt:'Quale versione?'},ctx));
 assert.equal(calls.length,1);assert.equal(calls[0]!.name,'model_complete');assert.equal(calls[0]!.input.model,'haiku');
 assert.match(String(calls[0]!.input.prompt),/Contenuto utile/);assert.doesNotMatch(String(calls[0]!.input.prompt),/MENU_VOCE/);
 assert.match(result,/La versione è 1\.2\.3/);assert.doesNotMatch(result,/Contenuto utile/);
 const failing=context({invokeTool:async()=>({type:'tool_result',callId:'x',output:'Richiesta modello non autorizzata',isError:true} as ToolResultPart)});
 const fallback=output(await webFetchTool.handler({url,prompt:'Quale versione?'},failing));
 assert.match(fallback,/non riuscita/);assert.match(fallback,/Contenuto utile/);
 const invalid=await webFetchTool.handler({url,prompt:'x',structured:true},context()) as any;assert.equal(invalid.isError,true);
});
