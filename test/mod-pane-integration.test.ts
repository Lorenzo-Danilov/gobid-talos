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
import { ModPaneScreen } from "../src/tui/mod-pane-screen.js";
import { makeTheme } from "../src/tui/branding.js";
import { DEFAULT_UI } from "../src/core/config.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
const tick = () => new Promise(resolve => setImmediate(resolve));

test("a portable mod opens a reactive pane through its command, handles controls and unloads cleanly", async t => {
  const root = mkdtempSync(join(tmpdir(), "mod-pane-live-")); t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, ".claude-plugin")); mkdirSync(join(root, "hooks"));
  writeFileSync(join(root, ".claude-plugin/plugin.json"), '{"name":"counter"}');
  writeFileSync(join(root, "hooks/hooks.json"), '{"modules":["./register.mjs"]}');
  writeFileSync(join(root, "hooks/register.mjs"), `import {atom,read,update} from 'claude-code';
const count=atom({plugin:'counter',key:'count'},0);let text='',mode='one';
export function register(on){
on('session.start',async($,e,next)=>{await $.command.register({name:'counter',description:'Counter pane'});return next(e)});
on('command.run',{command:'counter'},async($)=>{await $.ui.open({id:'counter',title:'Counter'});return {}});
on('ui.render',{component:'Pane'},async($,e,next)=>{if(e.requestId!=='counter')return next(e);const {Box,Text,Button,Input,Select}=$.ui.resolve(e);
return Box({children:[Text({children:'Count: '+await read($,count)}),Button({key:'more',label:'Add',onPress:()=>update($,count,v=>v+1)}),
Input({key:'text',label:'Text',value:text,onChange:v=>{text=v;$.ui.invalidate('ui.render')}}),
Select({key:'mode',label:'Mode',value:mode,options:[{label:'One',value:'one'},{label:'Two',value:'two'}],onSelect:v=>{mode=v;$.ui.invalidate('ui.render')}})]})});}
`);
  const host = new ExtensionHost(new ToolRegistry(), root), lifetime = new AbortController(); t.after(() => lifetime.abort());
  let pane: ExtensionPane | undefined;
  host.bind({ mode: "tui", ui: { openPane: value => { pane = value; }, confirm: async () => false, input: async () => null,
    select: async () => null, notify: () => assert.fail("pane must not write into chat"), setStatus() {}, setWidget() {} } });
  await host.setBundle("counter", api => loadPluginMods(inspectPlugin(root), api, {}, root, () => ({session_id:'session'}), lifetime.signal));
  await host.emit("session_start", {reason:'startup'});
  assert.ok(host.commands.has('counter')); await host.commands.get('counter')!.run('',host.publicApi()); assert.ok(pane);
  let refreshes=0; const screen=new ModPaneScreen(pane!,()=>makeTheme(DEFAULT_UI,GOBIDGROUP_DARK),()=>{refreshes++});
  screen.render(80,24); await tick();
  let frame=screen.render(80,24); assert.match(plainText(frame.join('\n')),/Count: 0/);
  screen.key('',{name:'return'}); await tick(); screen.render(80,24); await tick();
  frame=screen.render(80,24); assert.match(plainText(frame.join('\n')),/Count: 1/); assert.ok(refreshes>1);
  screen.key('',{name:'tab'});screen.key('é',{});await tick();screen.render(80,24);await tick();
  assert.match(plainText(screen.render(80,24).join('\n')),/Text: é/);
  screen.key('',{name:'tab'});screen.key('',{name:'right'});await tick();screen.render(80,24);await tick();
  assert.match(plainText(screen.render(80,24).join('\n')),/Mode: Two/);
  for(const width of [20,40,100]){screen.render(width,20);await tick();assert.ok(screen.render(width,20).every(line=>terminalWidth(line)<width));}
  lifetime.abort();assert.equal(pane!.signal.aborted,true);await assert.rejects(pane!.render(80,24));
  assert.equal(screen.key('',{name:'escape'}),'close'); await host.setBundle('counter',null);assert.equal(host.commands.has('counter'),false);
});

test("pane close middleware can retain a pane and then close it with the person's origin", async t => {
  const root = mkdtempSync(join(tmpdir(), "mod-pane-close-")); t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, ".claude-plugin")); mkdirSync(join(root, "hooks"));
  writeFileSync(join(root, ".claude-plugin/plugin.json"), '{"name":"close-guard"}');
  writeFileSync(join(root, "hooks/hooks.json"), '{"modules":["./register.mjs"]}');
  writeFileSync(join(root, "hooks/register.mjs"), `let attempts=0;export function register(on){
    on('session.start',async($,e,next)=>{await $.command.register({name:'open-close'});return next(e)});
    on('command.run',{command:'open-close'},async($)=>{await $.ui.open({id:'guarded'});return {}});
    on('ui.render',async($,e)=>{const {Text}=$.ui.resolve(e);return Text({children:'Close guard'})});
    on('ui.close',async($,e,next)=>{if(e.id!=='guarded'||e.origin.kind!=='person')throw Error('Wrong close origin');if(++attempts===1)return {};return next(e)})
  }`);
  const host = new ExtensionHost(new ToolRegistry(), root), lifetime = new AbortController(); t.after(() => lifetime.abort());
  let pane: ExtensionPane | undefined;
  host.bind({ mode: "tui", ui: { openPane: value => { pane = value; }, confirm: async () => false, input: async () => null,
    select: async () => null, notify() {}, setStatus() {}, setWidget() {} } });
  await host.setBundle("close", api => loadPluginMods(inspectPlugin(root), api, {}, root, () => ({session_id:"close"}), lifetime.signal));
  await host.emit("session_start", { reason: "startup" });
  await host.commands.get("open-close")!.run("", host.publicApi());
  assert.ok(pane);
  let closed = 0;
  const screen = new ModPaneScreen(pane!, () => makeTheme(DEFAULT_UI, GOBIDGROUP_DARK), () => {}, undefined, () => { closed++; });
  t.after(() => screen.dispose());
  assert.equal(screen.key("", { name: "escape" }), undefined); await tick(); await tick();
  assert.equal(pane!.signal.aborted, false); assert.equal(closed, 0);
  screen.key("", { name: "escape" }); await tick(); await tick();
  assert.equal(pane!.signal.aborted, true); assert.equal(closed, 1);
});

test('percentage pane heights follow fullscreen and inline viewport resizing',async t=>{
 const {jsx}=await import('../src/plugins/mod-ui-tree.js');
 for(const inline of [false,true]){
  const lifetime=new AbortController();let presses=0;
  const pane:ExtensionPane={id:'percent',title:'Percent pane',signal:lifetime.signal,
   render:async()=>jsx('Box',{height:'100%',justifyContent:'flex-end',children:jsx('Button',{key:'bottom',label:'Bottom action'})}),
   invoke:async(event)=>{if(event==='press')presses++;},subscribe:()=>()=>{},close(){}};
  const screen=new ModPaneScreen(pane,()=>makeTheme(DEFAULT_UI,GOBIDGROUP_DARK),()=>{},undefined,undefined,inline);
  t.after(()=>screen.dispose());
  for(const rows of [20,12,26]){
   screen.render(60,rows);await tick();const frame=screen.render(60,rows).map(plainText);
   assert.equal(frame.findIndex(line=>line.includes('Bottom action')),rows-(inline?1:4));
  }
  screen.key('',{name:'return'});await tick();assert.equal(presses,1);
  lifetime.abort();
 }
});

test('clipped Client regions receive original local pointer coordinates including captured release',async t=>{
 const {jsx,ClientRegion}=await import('../src/plugins/mod-ui-tree.js');
 const lifetime=new AbortController(),events:{type:string;x:number;y:number}[]=[];
 const pane:ExtensionPane={id:'clip-client',title:'Clipped client',signal:lifetime.signal,
  render:async()=>jsx('Box',{height:4,children:{type:ClientRegion,props:{key:'region',position:'absolute',left:-2,top:-1,width:8,height:3,
   onClientPointer:(event:{type:string;x:number;y:number})=>{events.push(event);},children:jsx('Text',{children:'row zero\nrow one\nrow two'})}}}),
  invoke:async()=>{},subscribe:()=>()=>{},close(){}};
 const screen=new ModPaneScreen(pane,()=>makeTheme(DEFAULT_UI,GOBIDGROUP_DARK),()=>{});t.after(()=>screen.dispose());
 screen.render(30,15);await tick();screen.render(30,15);
 screen.pointerEvent(2,4,{type:'down',button:'left'});
 assert.deepEqual(events.filter(event=>event.type==='down').map(event=>[event.x,event.y]),[[2,1]]);
 screen.pointerEvent(20,12,{type:'up',button:'left'});
 assert.deepEqual(events.filter(event=>event.type==='up').map(event=>[event.x,event.y]),[[20,9]]);
 lifetime.abort();
});

test('scroll-hidden controls cannot receive clicks through pane headers and footers',async t=>{
 const {jsx}=await import('../src/plugins/mod-ui-tree.js');
 const presses:string[]=[],lifetime=new AbortController();
 const pane:ExtensionPane={id:'scroll-hit',title:'Scroll pane',signal:lifetime.signal,
  render:async()=>jsx('Box',{children:Array.from({length:12},(_,index)=>jsx('Button',{key:String(index),label:'Action '+index}))}),
  invoke:async(event,key)=>{if(event==='press')presses.push(key);},subscribe:()=>()=>{},close(){}};
 const screen=new ModPaneScreen(pane,()=>makeTheme(DEFAULT_UI,GOBIDGROUP_DARK),()=>{});t.after(()=>screen.dispose());
 screen.render(30,10);await tick();screen.render(30,10);
 screen.pointer(2,8,true);await tick();assert.deepEqual(presses,[]);
 screen.scroll(3);screen.render(30,10);await tick();screen.render(30,10);
 screen.pointer(2,1,true);await tick();assert.deepEqual(presses,[]);
 screen.pointer(2,4,true);await tick();assert.deepEqual(presses,['3']);
 lifetime.abort();
});
