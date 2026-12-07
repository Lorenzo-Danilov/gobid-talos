import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ExtensionHost} from '../src/extensions/loader.js';
import type {ExtensionPane} from '../src/extensions/types.js';
import {ToolRegistry} from '../src/tools/registry.js';
import {inspectPlugin} from '../src/plugins/manifest.js';
import {loadPluginMods} from '../src/plugins/mods.js';
import {ModPaneScreen} from '../src/tui/mod-pane-screen.js';
import {makeTheme} from '../src/tui/branding.js';
import {DEFAULT_UI} from '../src/core/config.js';
import {GOBIDGROUP_DARK} from '../src/tui/theme.js';
import {plainText} from '../src/tui/terminal-text.js';
import {clientData} from '../src/plugins/mod-client-data.js';
import {uiMessageContinuation} from '../src/plugins/mod-ui-message.js';
const tick=()=>new Promise(resolve=>setTimeout(resolve,5));
async function frame(screen:ModPaneScreen,match:RegExp){
 let text='';for(let i=0;i<100;i++){text=plainText(screen.render(70,20).join('\n'));if(match.test(text))return text;await tick();}
 assert.match(text,match);return text;
}
async function fixture(t:any,component:string,pathAlias=false){
 const root=mkdtempSync(join(tmpdir(),'mod-client-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 mkdirSync(join(root,'.claude-plugin'));mkdirSync(join(root,'hooks'));
 writeFileSync(join(root,'.claude-plugin/plugin.json'),'{"name":"client-test"}');
 writeFileSync(join(root,'hooks/hooks.json'),'{"modules":["./register.mjs"]}');
 writeFileSync(join(root,'hooks/client.mjs'),component);
 writeFileSync(join(root,'hooks/register.mjs'),`const CLIENT_PATH='./client.mjs';let redraws=0,visible=true;export function register(on){
 on('session.start',async($,e,next)=>{await $.command.register({name:'client-test'});await $.command.register({name:'redraw-client'});await $.command.register({name:'toggle-client'});return next(e)});
 on('command.run',{command:'client-test'},async($)=>{await $.ui.open({id:'client-test',title:'Client'});return {}});
 on('command.run',{command:'toggle-client'},async($)=>{visible=!visible;$.ui.invalidate('ui.render');return {}});
 on('command.run',{command:'redraw-client'},async($)=>{$.ui.invalidate('ui.render');return {}});
 on('ui.render',{component:'Pane'},($,e)=>{const {Box,Text,Client}=$.ui.resolve(e);return Box({children:[Text({children:'Outer '+(++redraws)}),visible?Client({key:'counter',module:${pathAlias?'CLIENT_PATH':"'./client.mjs'"},props:{label:'Server'},width:30,height:4}):null]})});
 on('ui.message',async($,e,next)=>{if(next.origin.plugin!=='client'||e.element!=='counter'||e.module!=='hooks/client.mjs')throw Error('Wrong message identity');return {props:{label:e.data.label}}});
 }`);
 const tools=new ToolRegistry();const host=new ExtensionHost(tools,root),lifetime=new AbortController();t.after(()=>lifetime.abort());let pane:ExtensionPane|undefined;
 host.bind({mode:'tui',ui:{openPane:value=>{pane=value;},confirm:async()=>false,input:async()=>null,select:async()=>null,notify(){},setStatus(){},setWidget(){}}});
 await host.setBundle('client-test',api=>loadPluginMods(inspectPlugin(root),api,{},root,()=>({session_id:'session'}),lifetime.signal));
 await host.emit('session_start',{reason:'startup'});await host.commands.get('client-test')!.run('',host.publicApi());assert.ok(pane);
 const screen=new ModPaneScreen(pane!,()=>makeTheme(DEFAULT_UI,GOBIDGROUP_DARK),()=>{});t.after(()=>screen.dispose());
 return{host,lifetime,pane:pane!,screen,tools};
}

test('portable Client keeps local state and message replies repaint without rerunning ui.render',async t=>{
 const f=await fixture(t,`export default function Counter(props,s){const {Box,Text,Button}=s.elements;
 if(s.state===undefined)s.setState(0);
 return Box({children:[Text({children:props.label+' count '+(s.state??0)}),Button({key:'add',label:'Add',onPress:()=>{s.setState(s.state+1);s.post({label:'first'});s.post({label:'Reply'})}})]});}`);
 let leaked=0;f.tools.middleware.register('ui.message',async(e,next)=>{leaked++;return next(e);},{plugin:'other-plugin',signal:f.lifetime.signal});
 await frame(f.screen,/Server count 0/);
 f.screen.key('',{name:'return'});
 const after=await frame(f.screen,/Reply count 1/);assert.match(after,/Outer 1/);assert.equal(leaked,0);
 await f.host.commands.get('redraw-client')!.run('',f.host.publicApi());
 const redraw=await frame(f.screen,/Outer 2/);assert.match(redraw,/Server count 1/);
 f.lifetime.abort();assert.equal(f.pane.signal.aborted,true);await assert.rejects(f.pane.render(70,20));
});

test('Client pointer capture receives real release outside its region and keyboard focus returns with Escape',async t=>{
 const f=await fixture(t,`export default function Counter(p,s){const {Text}=s.elements;
 if(!s.state)s.setState({event:'ready'});
 s.onPointer(e=>s.setState({event:e.type+':'+e.x+','+e.y}));s.onKey(e=>s.setState({event:'key:'+e.key}));
 return Text({children:s.state?.event??'ready'});}`);
 await frame(f.screen,/ready/);
 f.screen.pointerEvent(4,5,{type:'down',button:'left'});await frame(f.screen,/down:2,0/);
 f.screen.pointerEvent(50,12,{type:'move',button:'left'});await frame(f.screen,/move:48,7/);
 f.screen.pointerEvent(50,12,{type:'up',button:'left'});await frame(f.screen,/up:48,7/);
 f.screen.key('x',{});await frame(f.screen,/key:x/);
 assert.equal(f.screen.key('',{name:'escape'}),undefined);assert.equal(f.pane.signal.aborted,false);
});

test('a Client render loop unmounts just the instance',async t=>{
 const f=await fixture(t,`export default function Loop(p,s){s.setState((s.state??0)+1);return s.elements.Text({children:'loop '+s.state});}`);
 const text=await frame(f.screen,/Loop di rendering Client/);assert.match(text,/Outer 1/);assert.equal(f.pane.signal.aborted,false);
});

test('bounded Client JSON rejects closures, cycles, excessive depth and oversized posts',()=>{
 for(const value of [()=>{},undefined,NaN,{x:()=>{}},'x'.repeat(100001)])assert.throws(()=>clientData(value));
 const cycle:any={};cycle.self=cycle;assert.throws(()=>clientData(cycle));
 let deep:any=null;for(let i=0;i<35;i++)deep={deep};assert.throws(()=>clientData(deep));
 assert.deepEqual(clientData({safe:[true,1,null]}),{safe:[true,1,null]});
});

test('ui.message continuation fixes instance coordinates and permits only data rewriting',async()=>{
 const input={surface:'terminal',component:'Pane',requestId:'p',element:'c',module:'./client.mjs',data:{a:1}};
 const next=uiMessageContinuation(input,async e=>e);
 assert.deepEqual((await next({...input,data:{a:2}})).data,{a:2});
 for(const key of ['surface','component','requestId','element','module'])await assert.rejects(next({...input,[key]:'forged'}),/immutabile/);
});

test('Client clocks and retained callbacks are revoked when their pane closes',async t=>{
 const f=await fixture(t,`export default function Clock(p,s){if(s.state===undefined){s.setState(0);s.every(16,()=>{s.setState(s.state+1);s.post({label:'tick'})});}return s.elements.Text({children:'ticks '+s.state});}`);
 await frame(f.screen,/ticks [1-9]/);
 let events=0;const release=f.pane.subscribe(()=>events++);
 f.pane.close();const stopped=events;await new Promise(resolve=>setTimeout(resolve,60));
 assert.equal(events,stopped);release();
});

test('a synchronous runaway Client is bounded and unmounted',async t=>{
 const f=await fixture(t,`export default function Runaway(p,s){while(true){}}`);
 await frame(f.screen,/timed out/);assert.equal(f.pane.signal.aborted,false);
});

test('Client source declarations reject variables, missing modules and escapes before import',async t=>{
 const {inspectClientModules}=await import('../src/plugins/mod-client-source.js');
 const root=mkdtempSync(join(tmpdir(),'client-source-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const file=join(root,'hook.mjs');writeFileSync(join(root,'view.mjs'),'export default ()=>null');
 writeFileSync(file,`const x=Client({key:'x',module:'./view.mjs'});`);
 assert.equal(inspectClientModules(root).get('./view.mjs'),'view.mjs');
 for(const source of [`Client({module:target})`,`Client({module:'./absent.mjs'})`,`Client({module:'../view.mjs'})`,`Client({key:'no-module'})`]){
  writeFileSync(file,source);assert.throws(()=>inspectClientModules(root));
 }
});

test('removing a Client key revokes its clock and recreating it starts fresh state',async t=>{
 const f=await fixture(t,`export default function Counter(p,s){if(s.state===undefined)s.setState(0);return s.elements.Box({children:[s.elements.Text({children:'count '+s.state}),s.elements.Button({label:'Add',onPress:()=>s.setState(s.state+1)})]});}`);
 await frame(f.screen,/count 0/);f.screen.key('',{name:'return'});await frame(f.screen,/count 1/);
 await f.host.commands.get('toggle-client')!.run('',f.host.publicApi());const removed=await frame(f.screen,/Outer 2/);assert.doesNotMatch(removed,/count/);
 await f.host.commands.get('toggle-client')!.run('',f.host.publicApi());await frame(f.screen,/count 0/);
});

test('AbovePrompt Client posts retain the band identity and local frames keep the outer render',async t=>{
 const {ModAbovePromptHost}=await import('../src/tui/mod-above-prompt-host.js');
 const root=mkdtempSync(join(tmpdir(),'client-band-')),controller=new AbortController();t.after(()=>{controller.abort();rmSync(root,{recursive:true,force:true});});
 mkdirSync(join(root,'.claude-plugin'));mkdirSync(join(root,'hooks'));
 writeFileSync(join(root,'.claude-plugin/plugin.json'),'{"name":"band-client"}');writeFileSync(join(root,'hooks/hooks.json'),'{"modules":["./register.mjs"]}');
 writeFileSync(join(root,'hooks/register.mjs'),`let renders=0;export function register(on){
 on('ui.render',{component:'AbovePrompt'},($,e)=>{const {Box,Text,Client}=$.ui.resolve(e);return Box({children:[Text({children:'renders '+(++renders)}),Client({key:'band',module:'./view.mjs',props:{label:'Initial'}})]})});
 on('ui.message',($,e)=>{if(e.component!=='AbovePrompt'||e.requestId!=='above-prompt'||e.module!=='hooks/view.mjs')throw Error('Invalid drawing identity');return {props:{label:'Updated'}}});}`);
 writeFileSync(join(root,'hooks/view.mjs'),`export default (p,s)=>s.elements.Button({label:p.label,onPress:()=>s.post({clicked:true})});`);
 const tools=new ToolRegistry(),host=new ExtensionHost(tools,root),band=new ModAbovePromptHost(()=>makeTheme(DEFAULT_UI,GOBIDGROUP_DARK),()=>{});t.after(()=>band.dispose());
 host.bind({mode:'tui',createToolContext:signal=>({signal,cwd:root,sessionId:'main'} as any),ui:{setAbovePrompt:p=>band.set(p),confirm:async()=>false,input:async()=>null,select:async()=>null,notify(){},setStatus(){},setWidget(){}}});
 await host.setBundle('band-client',api=>loadPluginMods(inspectPlugin(root),api,{},root,()=>({session_id:'main'}),controller.signal));
 await host.emit('session_start',{reason:'startup'});
 const wait=async(pattern:RegExp)=>{let text='';for(let i=0;i<100;i++){text=plainText(band.frame(60,6,true,false).join('\n'));if(pattern.test(text))return text;await tick();}assert.match(text,pattern);return text;};
 await wait(/Initial/);band.key('',{name:'return'});const result=await wait(/Updated/);assert.match(result,/renders 1/);
 controller.abort();assert.deepEqual(band.frame(60,6,true,false),[]);
});

test('a faulty module export leaves the surrounding pane available',async t=>{
 const f=await fixture(t,`export const invalid='no component';`);
 const text=await frame(f.screen,/default export/);assert.match(text,/Outer 1/);assert.equal(f.pane.signal.aborted,false);
});

test('native Client buttons keep keyboard activation after a pointer click without a key listener',async t=>{
 const f=await fixture(t,`export default function Counter(p,s){if(s.state===undefined)s.setState(0);return s.elements.Box({children:[s.elements.Text({children:'count '+s.state}),s.elements.Button({label:'Add',onPress:()=>s.setState(s.state+1)})]});}`);
 await frame(f.screen,/count 0/);f.screen.pointerEvent(4,6,{type:'down',button:'left'});f.screen.pointerEvent(4,6,{type:'up',button:'left'});
 await frame(f.screen,/count 1/);f.screen.key('',{name:'return'});await frame(f.screen,/count 2/);
});

test('late ui.message replies cannot replace props from a newer outer drawing',async t=>{
 const f=await fixture(t,`export default function Counter(p,s){return s.elements.Button({label:p.label,onPress:()=>s.post({clicked:true})});}`);
 let enter!:()=>void,finish!:()=>void;
 const entered=new Promise<void>(resolve=>enter=resolve),released=new Promise<void>(resolve=>finish=resolve);
 f.tools.middleware.register('ui.message',async()=>{enter();await released;return {props:{label:'Late'}};},{plugin:'client-test',tier:'prepend',signal:f.lifetime.signal});
 await frame(f.screen,/Server/);f.screen.key('',{name:'return'});
 await Promise.race([entered,new Promise((_,reject)=>setTimeout(()=>reject(new Error('message not delivered')),1000))]);
 await f.host.commands.get('redraw-client')!.run('',f.host.publicApi());await frame(f.screen,/Outer 2/);
 finish();await tick();await tick();const text=plainText(f.screen.render(70,20).join('\n'));assert.match(text,/Server/);assert.doesNotMatch(text,/Late/);
});


test('Client module paths resolve const alias chains and JSX expression containers before import',async t=>{
 const {inspectClientModules}=await import('../src/plugins/mod-client-source.js');
 const root=mkdtempSync(join(tmpdir(),'client-static-path-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const file=join(root,'hook.tsx');writeFileSync(join(root,'view.mjs'),'export default ()=>null');
 for(const source of [
  `const PATH='./view.mjs';const ALIAS=PATH;Client({module:ALIAS});`,
  `const PATH='./view.mjs';const x=<Client module={PATH}/>;`,
  `const x=<Client module={'./view.mjs'}/>;`,
 ]){writeFileSync(file,source);assert.equal(inspectClientModules(root).get('./view.mjs'),'view.mjs');}
 for(const source of [
  `let PATH='./view.mjs';Client({module:PATH});`,
  `const PATH='../view.mjs';Client({module:PATH});`,
  `const PATH='./absent.mjs';Client({module:PATH});`,
  `const PATH='./view.mjs';Client({module:PATH+suffix});`,
  `const PATH=OTHER;const OTHER=PATH;Client({module:PATH});`,
  `const PATH='./view.mjs';{const PATH='./view.mjs';Client({module:PATH});}`,
  `const PATH='./view.mjs';const x=<Client module={PATH+suffix}/>;`,
 ]){writeFileSync(file,source);assert.throws(()=>inspectClientModules(root));}
});

test('a real plugin Client loads a reviewed path declared through a const alias',async t=>{
 const f=await fixture(t,`export default function(p,s){return s.elements.Text({children:'ALIAS_CLIENT_LOADED'});}`,true);
 await frame(f.screen,/ALIAS_CLIENT_LOADED/);
});
