import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Session} from '../src/core/session.js';
import {MiddlewareRegistry} from '../src/extensions/middleware.js';
import {configureModReplay} from '../src/tui/mod-session-replay.js';
import {replaySession} from '../src/tui/session-replay.js';
import {invalidateAbovePrompt} from '../src/plugins/mod-above-prompt.js';
import {jsx} from '../src/plugins/mod-ui-tree.js';
import type {TuiTheme} from '../src/tui/branding.js';
const theme=new Proxy({},{get:()=> (text:string)=>text}) as TuiTheme;
const tick=()=>new Promise(resolve=>setTimeout(resolve,20));
function fixture(t:{after(fn:()=>void):void}){
 const root=mkdtempSync(join(tmpdir(),'talos-mod-replay-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const session=Session.create(root,'owner');session.append({role:'user',content:[{type:'text',text:'Original request'}]});
 session.append({role:'assistant',content:[{type:'tool_call',id:'call',name:'read_file',input:{path:'data'}}]});
 session.append({role:'tool',content:[{type:'tool_result',callId:'call',output:'Original result',isError:false}]});
 session.append({role:'assistant',content:[{type:'text',text:'Original answer'}]});
 const registry=new MiddlewareRegistry(),life=new AbortController();t.after(()=>life.abort());
 let current=session,renderer:((width:number)=>string)|undefined,width=80,output='';
 const control={write(text:string){output+=text;},replayConversation(render:(width:number)=>string){renderer=render;output=render(width);},
  isReplayConversation(render:(width:number)=>string){return renderer===render;},
  refreshReplayConversation(render:(width:number)=>string){if(renderer===render)output=render(width);}};
 const stop=configureModReplay(control,{registry,current:()=>current,context:signal=>({cwd:root,signal,sessionId:current.id,confirm:async()=>true})});t.after(stop);
 return{session,registry,life,control,output:()=>output,resize(w:number){width=w;if(renderer)output=renderer(width);},switch(){current=Session.create(root,'other');renderer=undefined;output='New session';}};
}
test('resume projects user, assistant and tool sites and invalidates without rewriting saved messages',async t=>{
 const f=fixture(t);let revision='first';const seen:string[]=[];
 f.registry.register('ui.render',e=>{seen.push(String(e.component));return jsx('Text',{children:revision+':'+e.component});},{plugin:'view',signal:f.life.signal});
 const before=JSON.stringify(f.session.history());replaySession(f.session,f.control,theme,80);await tick();
 for(const site of ['UserMessage','AssistantMessage','ToolUse','ToolResult'])assert.ok(seen.includes(site));
 assert.match(f.output(),/first:AssistantMessage/);revision='second';invalidateAbovePrompt(f.registry);await tick();assert.match(f.output(),/second:AssistantMessage/);
 assert.equal(JSON.stringify(f.session.history()),before);
 f.resize(35);await tick();assert.match(f.output(),/second:ToolResult/);
 f.life.abort();await tick();assert.match(f.output(),/Original answer/);assert.doesNotMatch(f.output(),/second:/);
});
test('late replay drawings cannot overwrite a switched conversation',async t=>{
 const f=fixture(t);let release!:()=>void;const gate=new Promise<void>(resolve=>release=resolve);
 f.registry.register('ui.render',async()=>{await gate;return jsx('Text',{children:'STALE'});},{plugin:'slow',signal:f.life.signal});
 replaySession(f.session,f.control,theme,80);await tick();f.switch();release();await tick();assert.equal(f.output(),'New session');
});
test('invalid replay decorators keep the native text and delegation can rewrite display text',async t=>{
 const f=fixture(t);
 f.registry.register('ui.render',(e,next)=>e.component==='AssistantMessage'?next({...e,props:{...e.props as object,text:'Displayed answer'}}):jsx('Button',{label:'Invalid in history'}),{plugin:'view',signal:f.life.signal});
 replaySession(f.session,f.control,theme,80);await tick();assert.match(f.output(),/Original request/);assert.match(f.output(),/Displayed answer/);assert.doesNotMatch(f.output(),/Invalid in history/);
});

test('a decorator pending during unload is cancelled and native replay remains visible',async t=>{
 const f=fixture(t);let started!:()=>void;const entered=new Promise<void>(resolve=>started=resolve);
 f.registry.register('ui.render',async()=>{started();await new Promise(()=>{});return null;},{plugin:'unsettled',signal:f.life.signal});
 replaySession(f.session,f.control,theme,80);await entered;f.life.abort();await tick();
 assert.match(f.output(),/Original answer/);assert.match(f.output(),/Original request/);
});
