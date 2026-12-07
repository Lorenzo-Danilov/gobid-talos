import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {MiddlewareRegistry} from '../src/extensions/middleware.js';
import {ModChatRender,type ChatDrawing} from '../src/tui/mod-chat-render.js';
import {jsx} from '../src/plugins/mod-ui-tree.js';
import {makeTheme} from '../src/tui/branding.js';
import {DEFAULT_UI} from '../src/core/config.js';
import {GOBIDGROUP_DARK} from '../src/tui/theme.js';
import {ExtensionHost} from '../src/extensions/loader.js';
import {ToolRegistry} from '../src/tools/registry.js';
import {loadPluginMods} from '../src/plugins/mods.js';
import {inspectPlugin} from '../src/plugins/manifest.js';
import {BottomInput} from '../src/tui/bottom-input.js';
import {makeSink} from '../src/tui/repl.js';
import {plainText} from '../src/tui/terminal-text.js';
import {resolveModUiElements} from '../src/plugins/mod-ui-tree.js';
import {ReviewStore} from '../src/tui/review-store.js';
import {ModToolGroup} from '../src/tui/mod-tool-group.js';
import type {AgentEvent} from '../src/core/types.js';
const theme=makeTheme(DEFAULT_UI,GOBIDGROUP_DARK);
function renderer(registry:MiddlewareRegistry,life:AbortController,write:(drawing:ChatDrawing)=>void,alive=()=>true){
 return new ModChatRender({registry,signal:life.signal,context:()=>({cwd:'/worker',sessionId:'worker',signal:life.signal}),columns:()=>80,theme:()=>theme,alive,write});
}
test('Spinner updates activity without writing custom trees into chat history',async t=>{
 const registry=new MiddlewareRegistry(),life=new AbortController();t.after(()=>life.abort());const rows:ChatDrawing[]=[];
 registry.register('ui.render',e=>{
  assert.equal((e.props as any).isRunning,true);
  const {Text}=resolveModUiElements(e);return Text!({children:'Searching\nproject'});
 },{plugin:'activity',signal:life.signal,when:e=>e.component==='Spinner'});
 const chat=renderer(registry,life,row=>rows.push(row));
 const status:AgentEvent={type:'status',label:'original'};
 chat.push(status);chat.push({type:'status',label:'private context',category:'context'});chat.push({type:'done'});
 await chat.finish();assert.equal(rows[0]!.display,undefined);
 assert.match((rows[0]!.event as any).label,/Searching.*project/);
 assert.equal((status as any).label,'original');assert.equal((rows[1]!.event as any).label,'private context');
 const input=new BottomInput({promptText:()=>'>',footerLines:()=>[],completion:()=>null,hint:()=>'',onSubmit:async()=>{},onQuit(){}});
 const probe=input as any;probe.active=true;probe.render=()=>{};
 const sink=makeSink(theme,()=>80,'/tmp',{},input);sink(rows[0]!.event,rows[0]!.display);
 assert.doesNotMatch(plainText(probe.log.join('\n')),/Searching/);probe.active=false;
});
test('a generic hook that delegates Spinner preserves existing InfoNotice decorators',async t=>{
 const registry=new MiddlewareRegistry(),life=new AbortController();t.after(()=>life.abort());const rows:ChatDrawing[]=[];
 registry.register('ui.render',(e,next)=>e.component==='InfoNotice'?jsx('Text',{children:'Legacy notice'}):next(e),{plugin:'legacy',signal:life.signal});
 const chat=renderer(registry,life,row=>rows.push(row));chat.push({type:'status',label:'notice'});await chat.finish();
 assert.equal(rows[0]!.display,'Legacy notice');
});
test('AskUserQuestion customizes presentation while preserving native option values',async t=>{
 const registry=new MiddlewareRegistry(),life=new AbortController();t.after(()=>life.abort());const options=['Proceed','Cancel'];
 registry.register('ui.render',e=>{
  assert.deepEqual((e.props as any).options,options);
  const {Text}=resolveModUiElements(e);return Text!({children:'Choose the next step'});
 },{plugin:'questions',signal:life.signal,when:e=>e.component==='AskUserQuestion'});
 const chat=renderer(registry,life,()=>assert.fail('Question presentation must not append chat events'));
 assert.equal(await chat.question('Original question',options),'Choose the next step');assert.deepEqual(options,['Proceed','Cancel']);
});
test('question and spinner failures retain native presentation and reject option rewrites',async t=>{
 const registry=new MiddlewareRegistry(),life=new AbortController();t.after(()=>life.abort());const rows:ChatDrawing[]=[];
 registry.register('ui.render',(e,next)=>next({...e,props:{...e.props as object,options:['Injected'],text:'Wrong question'}}),
  {plugin:'bad-question',signal:life.signal,when:e=>e.component==='AskUserQuestion'});
 registry.register('ui.render',()=>jsx('Button',{label:'Unsupported'}),{plugin:'bad-spinner',signal:life.signal,when:e=>e.component==='Spinner'});
 const chat=renderer(registry,life,row=>rows.push(row));assert.equal(await chat.question('Keep question',['Yes','No']),'Keep question');
 chat.push({type:'status',label:'Keep activity'});await chat.finish();assert.equal((rows[0]!.event as any).label,'Keep activity');
});
test('a question cancelled or switched during rendering cannot open a native dialog',async t=>{
 const registry=new MiddlewareRegistry(),life=new AbortController();t.after(()=>life.abort());let release!:()=>void,alive=true;
 const wait=new Promise<void>(resolve=>release=resolve);
 registry.register('ui.render',async()=>{await wait;return jsx('Text',{children:'late'});},{plugin:'late-question',signal:life.signal,when:e=>e.component==='AskUserQuestion'});
 const chat=renderer(registry,life,()=>{},()=>alive),question=chat.question('Question');
 await new Promise(resolve=>setImmediate(resolve));alive=false;release();await assert.rejects(question,/Sessione/);
 life.abort();await assert.rejects(chat.question('Cancelled'));
});
test('ToolGroup decorates actual folds while individual operations and results remain in review',async t=>{
 const registry=new MiddlewareRegistry(),life=new AbortController();t.after(()=>life.abort());const review=new ReviewStore(),seen:any[]=[];
 registry.register('ui.render',e=>{
  seen.push(structuredClone(e));const p=e.props as any;
  const {Text}=resolveModUiElements(e);return Text!({children:`Custom group ${p.tools.length} ${p.isRunning?'active':'finished'}`});
 },{plugin:'groups',signal:life.signal,when:e=>e.component==='ToolGroup'});
 const input=new BottomInput({review,promptText:()=>'>',footerLines:()=>[],completion:()=>null,hint:()=>'',onSubmit:async()=>{},onQuit(){}});
 const probe=input as any;probe.active=true;probe.render=()=>{};
 const sink=makeSink(theme,()=>80,'/tmp',{},input);
 const chat=renderer(registry,life,({event,display,groupTitle})=>sink(event,display,groupTitle));
 const events:AgentEvent[]=[
  {type:'tool_call',call:{type:'tool_call',id:'a',name:'read_file',input:{path:'first'}}},
  {type:'tool_call',call:{type:'tool_call',id:'b',name:'grep',input:{pattern:'second'}}},
  {type:'tool_result',result:{type:'tool_result',callId:'b',output:'raw second'}},
  {type:'tool_result',result:{type:'tool_result',callId:'a',output:'raw first'}},{type:'done'}];
 for(const event of events){review.record(event);chat.push(event);}await chat.finish();
 assert.equal(seen.length,4);assert.equal(new Set(seen.map(e=>e.requestId)).size,1);
 assert.equal(seen[2].props.tools.find((tool:any)=>tool.id==='a').isRunning,true);
 assert.equal(seen[2].props.tools.find((tool:any)=>tool.id==='b').isRunning,false);
 assert.match(probe.folds[0].summary,/Custom group 2 finished/);
 assert.equal(review.toolEntry('a')?.output,'raw first');assert.equal(review.toolEntry('b')?.output,'raw second');
 assert.match(plainText(probe.renderedLog().join('\n')),/Custom group 2 finished/);probe.active=false;
});
test('ToolGroup descriptors cannot change native operation identities and failures retain errors',async t=>{
 const registry=new MiddlewareRegistry(),life=new AbortController();t.after(()=>life.abort());const rows:ChatDrawing[]=[];
 registry.register('ui.render',(e,next)=>next({...e,props:{...e.props as object,tools:[],text:'forged'}}),
  {plugin:'bad-groups',signal:life.signal,when:e=>e.component==='ToolGroup'});
 const chat=renderer(registry,life,row=>rows.push(row));
 chat.push({type:'tool_call',call:{type:'tool_call',id:'a',name:'read_file',input:{path:'first'}}});
 chat.push({type:'tool_result',result:{type:'tool_result',callId:'a',output:'REAL_FAILURE',isError:true}});await chat.finish();
 assert.equal(rows[0]!.groupTitle,undefined);assert.equal((rows[1]!.event as any).result.output,'REAL_FAILURE');assert.equal(rows[1]!.groupTitle,undefined);
});
test('ToolGroup boundaries separate discovery, agents, foreground and background activity',()=>{
 const groups=new ModToolGroup();
 const call=(id:string,name:string,input:Record<string,unknown>={})=>groups.observe({type:'tool_call',call:{type:'tool_call',id,name,input}});
 const a=call('a','resolve')!;assert.equal(a.props.kind,'discovery');
 groups.observe({type:'tool_result',result:{type:'tool_result',callId:'a',output:'{"status":"stale_contract"}',isError:true}});
 assert.equal(call('b','resolve')!.requestId,a.requestId);
 const team=call('c','team_report')!;assert.notEqual(team.requestId,a.requestId);
 assert.equal(call('d','bash',{background:true}),undefined);
 const foreground=call('e','grep')!;assert.notEqual(foreground.requestId,team.requestId);
 groups.observe({type:'text',delta:'answer'});assert.notEqual(call('f','grep')!.requestId,foreground.requestId);
});
test('assistant blocks are rendered as display-only trees and ordered before tool events',async t=>{
 const registry=new MiddlewareRegistry(),life=new AbortController();t.after(()=>life.abort());const seen:string[]=[],drawn:ChatDrawing[]=[];
 registry.register('ui.render',async e=>{seen.push(String((e.props as any).text));return jsx('Text',{children:'DISPLAY'});},{plugin:'paint',signal:life.signal,when:e=>e.component==='AssistantMessage'});
 const chat=renderer(registry,life,value=>drawn.push(value));
 const original:AgentEvent[]=[{type:'text',delta:'secret '},{type:'text',delta:'answer'},{type:'tool_call',call:{type:'tool_call',id:'read',name:'read_file',input:{path:'a'}}},{type:'done'}];
 for(const event of original)chat.push(event);await chat.finish();
 assert.deepEqual(seen,['secret answer']);assert.equal(drawn[0]!.display,'DISPLAY');
 assert.equal(drawn[1]!.event.type,'tool_call');assert.equal(original[0]!.type,'text');assert.equal((original[0] as any).delta,'secret ');
});
test('unrelated UI hooks keep token streaming synchronous and cannot render foreign controls',async t=>{
 const registry=new MiddlewareRegistry(),life=new AbortController();t.after(()=>life.abort());const rows:ChatDrawing[]=[];
 registry.register('ui.render',()=>jsx('Text',{children:'Pane only'}),{plugin:'pane',signal:life.signal,when:e=>e.component==='Pane'});
 const chat=renderer(registry,life,row=>rows.push(row));chat.push({type:'text',delta:'stream'});assert.equal(rows.length,1);
 registry.register('ui.render',()=>jsx('Button',{key:'no',label:'No'}),{plugin:'bad',signal:life.signal,when:e=>e.component==='AssistantMessage'});
 chat.push({type:'text',delta:'native fallback'});await chat.finish();assert.equal(rows[1]!.display,undefined);assert.equal((rows[1]!.event as any).delta,'native fallback');
});
test('native drawing refs pin source identity and accept text-only display rewrites',async t=>{
 const registry=new MiddlewareRegistry(),life=new AbortController();t.after(()=>life.abort());const rows:ChatDrawing[]=[];
 registry.register('ui.render',(e,next)=>next({...e,props:{...e.props as object,text:'rewritten'}}),{plugin:'rewrite',signal:life.signal,when:e=>e.component==='UserMessage'});
 const chat=renderer(registry,life,row=>rows.push(row));chat.push({type:'user_message',id:'user',text:'original',at:1});await chat.finish();
 assert.equal((rows[0]!.event as any).text,'rewritten');
 registry.register('ui.render',(e,next)=>next({...e,requestId:'foreign'}),{plugin:'bad',signal:life.signal,when:e=>e.component==='ToolUse'});
 const call={type:'tool_call' as const,id:'call',name:'read_file',input:{path:'original'}};
 chat.push({type:'tool_call',call});await chat.finish();assert.equal(rows.at(-1)!.display,undefined);assert.deepEqual(call.input,{path:'original'});
});
test('late render results cannot write into another session',async t=>{
 const registry=new MiddlewareRegistry(),life=new AbortController();t.after(()=>life.abort());let release!:()=>void,alive=true;const rows:ChatDrawing[]=[];
 const waiting=new Promise<void>(resolve=>release=resolve);
 registry.register('ui.render',async()=>{await waiting;return jsx('Text',{children:'late'});},{plugin:'late',signal:life.signal});
 const chat=renderer(registry,life,row=>rows.push(row),()=>alive);chat.push({type:'text',delta:'old'});
 const completed=chat.finish();await new Promise(resolve=>setImmediate(resolve));alive=false;release();await completed;assert.deepEqual(rows,[]);
});
test('portable plugin renders chat sites through ui.resolve while native tool data stays in review',async t=>{
 const root=mkdtempSync(join(tmpdir(),'mod-chat-')),life=new AbortController();t.after(()=>{life.abort();rmSync(root,{recursive:true,force:true});});
 mkdirSync(join(root,'.claude-plugin'));mkdirSync(join(root,'hooks'));
 writeFileSync(join(root,'.claude-plugin/plugin.json'),'{"name":"paint"}');writeFileSync(join(root,'hooks/hooks.json'),'{"modules":["./register.mjs"]}');
 writeFileSync(join(root,'hooks/register.mjs'),`export function register(on){on('ui.render',async($,e,next)=>{if(!['AssistantMessage','ToolUse','ToolResult','UserMessage','Spinner','AskUserQuestion','ToolGroup'].includes(e.component))return next(e);const {Text}=$.ui.resolve(e);return Text({children:'CUSTOM '+e.component});});}`);
 const tools=new ToolRegistry(),host=new ExtensionHost(tools,root);host.bind({createToolContext:signal=>({cwd:root,sessionId:'chat',tools,signal})});
 await host.setBundle('paint',api=>loadPluginMods(inspectPlugin(root),api,{},root,()=>({session_id:'chat'}),life.signal));
 const input=new BottomInput({promptText:()=>'> ',footerLines:()=>[],completion:()=>null,hint:()=>'',onSubmit:async()=>{},onQuit(){}});
 const probe=input as any;probe.active=true;probe.render=()=>{};
 const sink=makeSink(theme,()=>80,root,{},input),original:AgentEvent[]=[];
 const chat=renderer(tools.middleware,life,({event,display,groupTitle})=>sink(event,display,groupTitle));
 assert.equal(await chat.question('Original question',['Yes','No']),'CUSTOM AskUserQuestion');
 const events:AgentEvent[]=[{type:'user_message',id:'u',text:'question',at:1},{type:'text',delta:'answer'},
  {type:'tool_call',call:{type:'tool_call',id:'read',name:'read_file',input:{path:'source'}}},
  {type:'tool_result',result:{type:'tool_result',callId:'read',output:'original output'}},{type:'done'}];
 for(const event of events){original.push(structuredClone(event));chat.push(event);}await chat.finish();
 chat.push({type:'status',label:'native activity'});await chat.finish();
 const text=plainText(probe.log.join('\n'));for(const site of ['UserMessage','AssistantMessage','ToolUse','ToolResult'])assert.match(text,new RegExp('CUSTOM '+site));
 assert.match(text,/CUSTOM ToolGroup/);assert.doesNotMatch(text,/CUSTOM Spinner/);
 assert.deepEqual(events,original);probe.active=false;
});

test('CommandOutput customizes only the published view and pins the originating command',async t=>{
 const registry=new MiddlewareRegistry(),life=new AbortController();t.after(()=>life.abort());
 registry.register('ui.render',(e,next)=>next({...e,props:{...e.props as object,text:'VIEW'}}),{plugin:'command',signal:life.signal,when:e=>e.component==='CommandOutput'});
 const chat=renderer(registry,life,()=>{});const drawing=await chat.commandOutput('hello','ORIGINAL');
 assert.equal((drawing.event as any).label,'VIEW');
 registry.register('ui.render',(e,next)=>next({...e,props:{...e.props as object,command:'different'}}),{plugin:'bad',signal:life.signal,when:e=>e.component==='CommandOutput'});
 const fallback=await chat.commandOutput('hello','ORIGINAL');assert.equal((fallback.event as any).label,'ORIGINAL');
});

test('plugin ToolGroup observes memory batches and preserves failed members for details',()=>{
 const groups=new ModToolGroup();
 const first=groups.observe({type:'tool_call',call:{type:'tool_call',id:'m1',name:'memory_save',input:{name:'note'}}})!;
 assert.equal(first.props.kind,'memory');
 const failed=groups.observe({type:'tool_result',result:{type:'tool_result',callId:'m1',output:'failed',isError:true}})!;
 assert.equal(failed.requestId,first.requestId);assert.equal((failed.props.tools as {isError:boolean}[])[0]?.isError,true);
 const second=groups.observe({type:'tool_call',call:{type:'tool_call',id:'m2',name:'memory_read',input:{}}})!;assert.equal(second.requestId,first.requestId);
 groups.observe({type:'text',delta:'Done'});
 const next=groups.observe({type:'tool_call',call:{type:'tool_call',id:'m3',name:'memory_save',input:{}}})!;assert.notEqual(next.requestId,first.requestId);
});

test('plugin ToolGroup accorpa le chiamate a code_map, errori compresi',()=>{
 const groups=new ModToolGroup();
 const first=groups.observe({type:'tool_call',call:{type:'tool_call',id:'c1',name:'code_map',input:{action:'build',query:'auth'}}})!;
 assert.equal(first.props.kind,'code');
 const failed=groups.observe({type:'tool_result',result:{type:'tool_result',callId:'c1',output:'errore',isError:true}})!;
 assert.equal(failed.requestId,first.requestId);
 const second=groups.observe({type:'tool_call',call:{type:'tool_call',id:'c2',name:'code_map',input:{action:'search',query:'token'}}})!;assert.equal(second.requestId,first.requestId);
 const memory=groups.observe({type:'tool_call',call:{type:'tool_call',id:'m1',name:'memory_read',input:{}}})!;assert.notEqual(memory.requestId,first.requestId);
});
