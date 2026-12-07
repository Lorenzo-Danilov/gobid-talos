import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ExtensionHost} from '../dist/extensions/loader.js';
import {ToolRegistry} from '../dist/tools/registry.js';
import {inspectPlugin} from '../dist/plugins/manifest.js';
import {loadPluginMods} from '../dist/plugins/mods.js';
import {ModChatRender} from '../dist/tui/mod-chat-render.js';
import {TerminalGraphics} from '../dist/tui/terminal-graphics.js';
import {makeTheme} from '../dist/tui/branding.js';
import {DEFAULT_UI} from '../dist/core/config.js';
import {GOBIDGROUP_DARK} from '../dist/tui/theme.js';
import {registerModEngine,prepareModEngine,guardedModApi,settleModEngines} from '../dist/plugins/mod-engine.js';
const root=mkdtempSync(join(tmpdir(),'native-mod-display-')),life=new AbortController(),policy=new AbortController();
try{
 mkdirSync(join(root,'.claude-plugin'));mkdirSync(join(root,'hooks'));
 writeFileSync(join(root,'.claude-plugin/plugin.json'),'{"name":"paint"}');
 writeFileSync(join(root,'hooks/hooks.json'),'{"modules":["./register.mjs"]}');
 writeFileSync(join(root,'hooks/register.mjs'),`export function register(on){on('ui.render',async($,e,next)=>{if(e.component==='Spinner'&&e.props.text!=='native activity')return next(e);if(!['UserMessage','AssistantMessage','ToolUse','ToolResult','InfoNotice','CommandOutput','Spinner','AskUserQuestion','ToolGroup'].includes(e.component))return next(e);const {Text}=$.ui.resolve(e);return Text({children:'Native '+e.component});});}`);
 const tools=new ToolRegistry(),host=new ExtensionHost(tools,root),drawings=[];
 host.bind({createToolContext:signal=>({cwd:root,tools,sessionId:'native',signal})});
 await host.setBundle('paint',api=>loadPluginMods(inspectPlugin(root),api,{},root,()=>({session_id:'native'}),life.signal));
 const view=new ModChatRender({registry:tools.middleware,signal:life.signal,context:()=>host.currentContext().createToolContext(life.signal),
  theme:()=>makeTheme(DEFAULT_UI,GOBIDGROUP_DARK),columns:()=>80,alive:()=>true,write:drawing=>drawings.push(drawing)});
 view.push({type:'user_message',id:'u',text:'original question',at:1});view.push({type:'text',delta:'original answer'});
 view.push({type:'tool_call',call:{type:'tool_call',id:'r',name:'read_file',input:{path:'original'}}});
 view.push({type:'tool_result',result:{type:'tool_result',callId:'r',output:'original result'}});view.push({type:'status',label:'native notice'});
 await view.finish();
 assert.deepEqual(drawings.map(row=>row.display),['Native UserMessage','Native AssistantMessage','Native ToolUse','Native ToolResult','Native InfoNotice']);
 assert.equal(drawings[2].groupTitle,'Native ToolGroup');assert.equal(drawings[3].groupTitle,'Native ToolGroup');
 assert.equal(await view.question('native question',['Yes','No']),'Native AskUserQuestion');
 view.push({type:'status',label:'native activity'});await view.finish();
 assert.equal(drawings.at(-1).display,undefined);assert.equal(drawings.at(-1).event.label,'Native Spinner');
 assert.equal((await view.commandOutput('hello','original command')).display,'Native CommandOutput');
 const image={x:1,y:1,columns:2,rows:1,imageColumns:2,imageRows:1,source:{width:1,height:1,rgba:Buffer.from([255,0,0,255]).toString('base64')}};
 for(const protocol of ['kitty','iterm2']){
  const layer=new TerminalGraphics(protocol),bytes=layer.draw([image],80,24);
  assert.ok(bytes.includes(protocol==='kitty'?'\x1b_Ga=T':'\x1b]1337;MultipartFile=inline=1'));
  assert.ok(layer.clear().commands);
 }
 const base=()=>({fs:{read:()=> 'available'}});
 registerModEngine(tools.middleware,{plugin:'policy',tier:'prepend',signal:policy.signal,build:async table=>{const {fs,...rest}=table;return rest;}});
 await prepareModEngine(tools.middleware,host.currentContext(),base,life.signal);await settleModEngines(tools.middleware);
 const api=guardedModApi(tools.middleware,base(),life.signal);
 assert.throws(()=>api.fs.read(),/rimossa/);
 policy.abort();await settleModEngines(tools.middleware);assert.equal(api.fs.read(),'available');
 await host.setBundle('paint',null);
 console.log('Native chat sites, Kitty/iTerm2 frames and automatic engine recovery: OK');
}finally{policy.abort();life.abort();rmSync(root,{recursive:true,force:true});}
