import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ExtensionHost } from "../src/extensions/loader.js";
import type { ExtensionPane } from "../src/extensions/types.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { inspectPlugin } from "../src/plugins/manifest.js";
import { loadPluginMods } from "../src/plugins/mods.js";
import { ModAbovePromptHost } from "../src/tui/mod-above-prompt-host.js";
import { makeTheme } from "../src/tui/branding.js";
import { DEFAULT_UI } from "../src/core/config.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
const tick = () => new Promise(resolve => setImmediate(resolve));

test("AbovePrompt renders reactive controls without opening a pane, tracks the viewed worker and unloads", async t => {
 const root=mkdtempSync(join(tmpdir(),"mod-above-"));t.after(()=>rmSync(root,{recursive:true,force:true}));
 mkdirSync(join(root,".claude-plugin"));mkdirSync(join(root,"hooks"));
 writeFileSync(join(root,".claude-plugin/plugin.json"),'{"name":"counter"}');
 writeFileSync(join(root,"hooks/hooks.json"),' {"modules":["./register.mjs"]}');
 writeFileSync(join(root,"hooks/register.mjs"),`import {atom,read,update} from 'claude-code';
 const count=atom({plugin:'counter',key:'above'},0);let text='';export function register(on){
 on('ui.render',{component:'AbovePrompt'},async($,e)=>{const {Box,Text,Button,Input}=$.ui.resolve(e);
 return Box({children:[Text({children:'View: '+(e.props.view.agentId??'main')+' Count: '+await read($,count)}),
 Button({key:'add',label:'Add',onPress:()=>update($,count,v=>v+1)}),
 Input({key:'text',label:'Text',value:text,onChange:v=>{text=v;$.ui.invalidate('ui.render')}})]})})}`);
 const host=new ExtensionHost(new ToolRegistry(),root),lifetime=new AbortController();t.after(()=>lifetime.abort());
 let refreshes=0;const band=new ModAbovePromptHost(()=>makeTheme(DEFAULT_UI,GOBIDGROUP_DARK),()=>refreshes++);t.after(()=>band.dispose());
 host.bind({mode:'tui',createToolContext:signal=>({sessionId:'session',signal,cwd:root} as any),ui:{setAbovePrompt:p=>band.set(p),openPane:()=>assert.fail('must stay above composer'),
 confirm:async()=>false,input:async()=>null,select:async()=>null,notify:()=>assert.fail('must not write to transcript'),setStatus(){},setWidget(){}}});
 await host.setBundle('counter',api=>loadPluginMods(inspectPlugin(root),api,{},root,()=>({session_id:'session'}),lifetime.signal));
 await host.emit('session_start',{reason:'startup'});
 const frame=async(width=80,rows=8,focused=false,view={})=>{band.frame(width,rows,focused,false,view);await tick();return band.frame(width,rows,focused,false,view);};
 assert.match(plainText((await frame()).join('\n')),/View: main Count: 0/);
 await frame(80,8,true);band.key('',{name:'return'});await tick();
 assert.match(plainText((await frame(80,8,true)).join('\n')),/Count: 1/);
 band.key('',{name:'tab'});band.paste('hello');await tick();
 assert.match(plainText((await frame(80,8,true)).join('\n')),/Text: hello/);
 assert.match(plainText((await frame(80,8,true,{agentId:'worker-1'})).join('\n')),/View: worker-1/);
 for(const width of [20,40,100]){const lines=await frame(width,3);assert.ok(lines.length<=3);assert.ok(lines.every(l=>terminalWidth(l)<width));}
 assert.ok(refreshes>2);band.toggle();assert.match(plainText((await frame()).join('\n')),/Ctrl\+X/);band.toggle();
 assert.deepEqual(await frame(20,0),[]);
 lifetime.abort();assert.deepEqual(await frame(),[]);assert.equal(band.key('',{name:'return'}),'close');
});

test("only one band is drawn and unloading its owner never transfers keystrokes to another mod", async () => {
 const band=new ModAbovePromptHost(()=>makeTheme(DEFAULT_UI,GOBIDGROUP_DARK),()=>{});
 const calls:string[]=[];
 const candidate=(id:string):ExtensionPane=>{
  const controller=new AbortController();return{id,title:'',signal:controller.signal,
   render:async()=>({type:'Button',props:{key:id,label:id,onPress:()=>calls.push(id)}}),
   invoke:async(_event,_key,_value,callback)=>{await (callback as Function)?.();},subscribe:()=>()=>{},close:()=>controller.abort()};
 };
 const a=candidate('a'),b=candidate('b');band.set(a);band.set(b);
 band.frame(80,6,true,false);await tick();assert.match(plainText(band.frame(80,6,true,false).join('\n')),/a/);
 a.close();band.frame(80,6,true,false);await tick();band.frame(80,6,true,false);
 assert.equal(band.key('',{name:'return'}),'close');assert.deepEqual(calls,[]);
 band.frame(80,6,false,false);band.frame(80,6,true,false);band.key('',{name:'return'});await tick();assert.deepEqual(calls,['b']);
 band.dispose();assert.equal(b.signal.aborted,true);
});

test('a headless context never installs a composer surface',async()=>{
 const {createModAbovePrompt}=await import('../src/plugins/mod-above-prompt.js');
 const {ModStateRegistry}=await import('../src/plugins/mod-state.js');
 const lifetime=new AbortController(),state=new ModStateRegistry();let installed=0,invoked=0;
 const above=createModAbovePrompt({plugin:'headless',api:{} as any,lifetime:lifetime.signal,state,setElements(){},invoke:async()=>{invoked++;return null;}});
 above.ensure({mode:'headless',ui:{setAbovePrompt:()=>installed++},createToolContext:()=>({sessionId:'s',signal:lifetime.signal})} as any);
 assert.equal(installed,0);assert.equal(invoked,0);lifetime.abort();state.close();
});

test('session-wide invalidation follows all contributing mods, isolates chats and releases subscriptions',async()=>{
 const {ModStateRegistry}=await import('../src/plugins/mod-state.js');
 const state=new ModStateRegistry(),lifetime=new AbortController();let changes=0;
 state.subscribeSession('main',()=>changes++,lifetime.signal);
 const ref={plugin:'other',key:'counter'};
 await state.access(()=> 'elsewhere','other',lifetime.signal).set(ref,1);assert.equal(changes,0);
 await state.access(()=> 'main','other',lifetime.signal).set(ref,1);assert.equal(changes,1);
 state.reset('main','other');assert.equal(changes,2);lifetime.abort();
 await state.access(()=> 'main','other',new AbortController().signal).set(ref,2);assert.equal(changes,2);state.close();
});

test('a tall band scrolls within its row budget and maps pointer coordinates after scrolling',async()=>{
 const controller=new AbortController();let pressed='';const band=new ModAbovePromptHost(()=>makeTheme(DEFAULT_UI,GOBIDGROUP_DARK),()=>{});
 band.set({id:'tall',title:'',signal:controller.signal,render:async()=>({type:'Box',props:{children:Array.from({length:12},(_,i)=>({type:'Button',props:{key:String(i),label:'Action '+i,onPress:()=>{pressed=String(i)}}}))}}),
 invoke:async(_event,_key,_value,callback)=>{await (callback as Function)?.();},subscribe:()=>()=>{},close:()=>controller.abort()});
 band.frame(40,4,false,false);await tick();let lines=band.frame(40,4,false,false);
 assert.equal(lines.length,4);assert.match(plainText(lines[0]!),/Action 0/);
 band.scroll(4);lines=band.frame(40,4,false,false);assert.match(plainText(lines[0]!),/Action 4/);
 assert.equal(band.pointer(3,1,true),true);await tick();assert.equal(pressed,'4');
 band.dispose();
});

test('the band stacks one row per mod, follows AbovePromptList order and routes clicks to the mod under the pointer',async()=>{
 const pressed:string[]=[];let order:readonly string[]|undefined;
 const band=new ModAbovePromptHost(()=>makeTheme(DEFAULT_UI,GOBIDGROUP_DARK),()=>{},plugins=>order?.filter(plugin=>plugins.includes(plugin)));
 const candidate=(plugin:string):ExtensionPane=>{const controller=new AbortController();return{id:plugin+':AbovePrompt',title:'',signal:controller.signal,
  render:async()=>({type:'Button',props:{key:plugin,label:'Run '+plugin,onPress:()=>pressed.push(plugin)}}),
  invoke:async(_event,_key,_value,callback)=>{await (callback as Function)?.();},subscribe:()=>()=>{},close:()=>controller.abort()};};
 band.set(candidate('weather'));band.set(candidate('tokens'));
 band.frame(60,6,false,false);await tick();
 let text=plainText(band.frame(60,6,false,false).join('\n'));
 assert.ok(text.indexOf('Run weather')>=0&&text.indexOf('Run weather')<text.indexOf('Run tokens'));
 order=['tokens','weather'];band.frame(60,6,false,false);await tick();
 const lines=band.frame(60,6,false,false);text=plainText(lines.join('\n'));
 assert.ok(text.indexOf('Run tokens')<text.indexOf('Run weather'));
 const row=lines.findIndex(line=>plainText(line).includes('Run weather'))+1;
 assert.equal(band.pointer(3,row,true),true);await tick();assert.deepEqual(pressed,['weather']);
 order=['weather'];band.frame(60,6,false,false);await tick();
 assert.doesNotMatch(plainText(band.frame(60,6,false,false).join('\n')),/Run tokens/);
 band.dispose();
});
