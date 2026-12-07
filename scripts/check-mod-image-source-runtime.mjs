import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ExtensionHost} from '../dist/extensions/loader.js';
import {ToolRegistry} from '../dist/tools/registry.js';
import {builtinTools} from '../dist/tools/builtin.js';
import {inspectPlugin} from '../dist/plugins/manifest.js';
import {loadPluginMods} from '../dist/plugins/mods.js';
import {loadModImageSource} from '../dist/plugins/mod-image-source.js';
import {readBoundedBinary} from '../dist/tools/bounded-binary.js';
import {TerminalGraphics} from '../dist/tui/terminal-graphics.js';
const root=mkdtempSync(join(tmpdir(),'native-image-source-')),life=new AbortController();let shared;
try{
 mkdirSync(join(root,'.claude-plugin'));mkdirSync(join(root,'hooks'));
 writeFileSync(join(root,'.claude-plugin/plugin.json'),'{"name":"image-source"}');
 writeFileSync(join(root,'hooks/hooks.json'),'{"modules":["./register.mjs"]}');
 writeFileSync(join(root,'pixel.rgb'),Buffer.from([255,0,0]));
 writeFileSync(join(root,'hooks/register.mjs'),`export function register(on){
  on('session.start',async($,e,next)=>{await $.command.register({name:'image'});await $.command.register({name:'frame'});return next(e)});
  on('command.run',{command:'image'},async($)=>{await $.ui.open({id:'image'});return{}});
  on('command.run',{command:'frame'},async($)=>{await $.ui.blit({requestId:'image',key:'pixel',source:{file:'pixel.rgb',format:'rgb',width:1,height:1}});return{}});
  on('ui.render',{component:'Pane'},($,e)=>$.ui.resolve(e).Image({key:'pixel',source:{file:'pixel.rgb',format:'rgb',width:1,height:1},columns:1,rows:1,alt:'fallback'}));}`);
 const tools=new ToolRegistry();for(const tool of builtinTools)tools.register(tool);
 const host=new ExtensionHost(tools,root);let pane,denied=false;
 host.bind({mode:'tui',createToolContext:signal=>({cwd:root,tools,signal,sessionId:'native-images',fsRoots:[],confirm:async()=>true,
  guardToolCall:()=>{if(denied)throw Error('denied');}}),ui:{...host.currentContext().ui,openPane:value=>{pane=value;},notify:()=>assert.fail('Image must not write chat notices')}});
 await host.setBundle('image-source',api=>loadPluginMods(inspectPlugin(root),api,{},root,()=>({session_id:'native-images'}),life.signal));
 await host.emit('session_start',{reason:'startup'});await host.commands.get('image').run('',host.publicApi());
 const red=(await pane.render(20,5)).props.source;
 assert.deepEqual([...Buffer.from(red.rgba,'base64')],[255,0,0,255]);
 for(const protocol of ['kitty','iterm2']){
  const graphics=new TerminalGraphics(protocol);
  const bytes=graphics.draw([{x:0,y:0,columns:1,rows:1,imageColumns:1,imageRows:1,source:red}],20,5);
  assert.ok(bytes.includes(protocol==='kitty'?'\x1b_Ga=T':'\x1b]1337;MultipartFile=inline=1'));graphics.clear();
 }
 writeFileSync(join(root,'pixel.rgb'),Buffer.from([0,0,255]));await host.commands.get('frame').run('',host.publicApi());
 assert.deepEqual([...Buffer.from((await pane.render(20,5)).props.source.rgba,'base64')],[0,0,255,255]);
 denied=true;writeFileSync(join(root,'pixel.rgb'),Buffer.from([0,255,0]));await host.commands.get('frame').run('',host.publicApi());
 assert.deepEqual([...Buffer.from((await pane.render(20,5)).props.source.rgba,'base64')],[0,0,255,255]);
 if(process.platform==='linux'){
  const name=`/talos-image-node-${process.pid}`;shared='/dev/shm'+name;writeFileSync(shared,Buffer.from([1,2,3]));
  const source=await loadModImageSource({shm:name,format:'rgb',width:1,height:1},async(path,signal)=>(await readBoundedBinary(path,100,signal)).toString('base64'),life.signal);
  assert.deepEqual([...Buffer.from(source.rgba,'base64')],[1,2,3,255]);
 }
 await host.setBundle('image-source',null);assert.equal(pane.signal.aborted,true);
 console.log('Native Image file/shm snapshots, permission gates, blit and terminal transport: OK');
}finally{life.abort();if(shared)rmSync(shared,{force:true});rmSync(root,{recursive:true,force:true});}
