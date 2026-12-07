import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync,symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {loadModImageSource,MOD_IMAGE_MAX_BYTES} from '../src/plugins/mod-image-source.js';
import {ModGraphics} from '../src/plugins/mod-graphics.js';
import {withModClients} from '../src/plugins/mod-client-pane.js';
import {jsx,type ModUiElement} from '../src/plugins/mod-ui-tree.js';
import {renderModImage} from '../src/tui/mod-pane-raster.js';
import {readBoundedBinary} from '../src/tools/bounded-binary.js';
import {ExtensionHost} from '../src/extensions/loader.js';
import {ToolRegistry} from '../src/tools/registry.js';
import {builtinTools} from '../src/tools/builtin.js';
import {inspectPlugin} from '../src/plugins/manifest.js';
import {loadPluginMods} from '../src/plugins/mods.js';
import type {ExtensionPane} from '../src/extensions/types.js';
const rgb=Buffer.from([255,0,0]).toString('base64'),rgba=Buffer.from([255,0,0,255]).toString('base64');
const raw={file:'frame.rgb',format:'rgb',width:1,height:1};
const props={key:'frame',columns:1,rows:1,alt:'Unavailable'};
const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==';

test('file RGB and RGBA become bounded pixel snapshots, with exact byte counts',async()=>{
 const signal=new AbortController().signal,paths:string[]=[];
 const source=await loadModImageSource(raw,async path=>{paths.push(path);return rgb;},signal);
 assert.deepEqual(source,{width:1,height:1,rgba});assert.deepEqual(paths,['frame.rgb']);
 assert.match(renderModImage({...props,source},1).join(''),/48;2;255;0;0/);
 assert.deepEqual(await loadModImageSource({...raw,format:'rgba'},async()=>rgba,signal),source);
 const image=await loadModImageSource({file:'image.png',format:'png'},async()=>png,signal);
 assert.deepEqual(image,{png});assert.match(renderModImage({...props,source:image},1).join(''),/48;2;255;0;0/);
 await assert.rejects(loadModImageSource(raw,async()=>rgba,signal),/Dimensione/);
 await assert.rejects(loadModImageSource({...raw,format:'png'},async()=>rgb,signal),/PNG/);
 await assert.rejects(loadModImageSource(raw,async()=>'%bad',signal),/Byte/);
 await assert.rejects(loadModImageSource(raw,async()=>Buffer.alloc(MOD_IMAGE_MAX_BYTES+1).toString('base64'),signal),/limite/);
});
test('a real Linux shared-memory file can be snapshotted without unlinking its producer buffer',{skip:process.platform!=='linux'},async t=>{
 const name=`/talos-image-test-${process.pid}-${Date.now()}`,path='/dev/shm'+name;
 writeFileSync(path,Buffer.from([255,0,0]));t.after(()=>rmSync(path,{force:true}));
 const signal=new AbortController().signal;
 const source=await loadModImageSource({shm:name,format:'rgb',width:1,height:1},async(path,signal)=>(await readBoundedBinary(path,MOD_IMAGE_MAX_BYTES,signal)).toString('base64'),signal);
 assert.deepEqual(source,{width:1,height:1,rgba});assert.equal((await readBoundedBinary(path,3,signal)).length,3);
});
test('shm names map to Linux shared memory only, with malformed sources rejected before reading',async()=>{
 const signal=new AbortController().signal,paths:string[]=[];let reads=0;
 const read=async(path:string)=>{reads++;paths.push(path);return rgb;};
 assert.deepEqual(await loadModImageSource({shm:'/talos-frame',format:'rgb',width:1,height:1},read,signal,'linux'),{width:1,height:1,rgba});
 assert.deepEqual(paths,['/dev/shm/talos-frame']);reads=0;
 for(const source of [{...raw,shm:'/also'},{...raw,width:3000},{...raw,width:1024,height:1024},
  {shm:'/../escape',format:'rgb',width:1,height:1},{shm:'/..',format:'rgb',width:1,height:1},{...raw,file:'bad\nname'}])
  await assert.rejects(loadModImageSource(source,read,signal,'linux'));
 await assert.rejects(loadModImageSource({shm:'/name',format:'rgb',width:1,height:1},read,signal,'darwin'),/Linux/);
 assert.equal(reads,0);
});
test('bounded binary reads reject devices, FIFO, symlinks, excess bytes and cancellation',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'image-bytes-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const path=join(dir,'data');writeFileSync(path,Buffer.from([1,2,3]));const signal=new AbortController().signal;
 assert.deepEqual(await readBoundedBinary(path,3,signal),Buffer.from([1,2,3]));
 await assert.rejects(readBoundedBinary(path,2,signal),/limite/);
 await assert.rejects(readBoundedBinary(dir,10,signal));
 const life=new AbortController();life.abort();await assert.rejects(readBoundedBinary(path,3,life.signal));
 if(process.platform==='linux'){
  symlinkSync(path,join(dir,'link'));await assert.rejects(readBoundedBinary(join(dir,'link'),3,signal));
  await assert.rejects(readBoundedBinary('/dev/zero',10,signal),/regolare/);
  const fifo=join(dir,'pipe'),created=spawnSync('mkfifo',[fifo]);assert.equal(created.status,0);
  await assert.rejects(readBoundedBinary(fifo,10,signal),/regolare/);
 }
});
test('native byte reads preserve authorized symlinks and reject secret aliases and escaped roots',{skip:process.platform==='win32'},async t=>{
 const root=mkdtempSync(join(tmpdir(),'binary-gates-')),outside=mkdtempSync(join(tmpdir(),'binary-outside-'));
 t.after(()=>{rmSync(root,{recursive:true,force:true});rmSync(outside,{recursive:true,force:true});});
 writeFileSync(join(root,'pixel'),Buffer.from([1,2,3]));symlinkSync(join(root,'pixel'),join(root,'alias'));
 writeFileSync(join(root,'.env'),'KEY=private');symlinkSync(join(root,'.env'),join(root,'secret-alias'));
 writeFileSync(join(outside,'pixel'),Buffer.from([9]));symlinkSync(join(outside,'pixel'),join(root,'escape'));
 const read=builtinTools.find(tool=>tool.name==='read_file')!,ctx={cwd:root,signal:new AbortController().signal,fsRoots:[],
   filePolicy:{access:()=>{},secret:(path:string)=>path.endsWith('.env')}};
 const good=await read.handler({path:'alias',structured:true,as:'bytes'},ctx) as any;assert.equal(good.structuredContent.base64,'AQID');
 const secret=await read.handler({path:'secret-alias',structured:true,as:'bytes'},ctx) as any;assert.equal(secret.isError,true);assert.match(secret.output,/segreti/);
 const escaped=await read.handler({path:'escape',structured:true,as:'bytes'},ctx) as any;assert.equal(escaped.isError,true);assert.match(escaped.output,/radici/);
});
test('external image blits coalesce in call order without rerendering the plugin or overwriting newer pixels',async t=>{
 const life=new AbortController();t.after(()=>life.abort());const graphics=new ModGraphics(life.signal);
 let renders=0,changes=0,reads=0;const releases=new Map<string,(value:Record<string,unknown>)=>void>();
 const node=graphics.own(jsx('Image',{...props,source:raw}),async(source)=>{
  reads++;if(source.file==='frame.rgb')return {width:1,height:1,rgba};
  return new Promise(resolve=>releases.set(String(source.file),resolve));
 });
 const base:ExtensionPane={id:'images',title:'Images',signal:life.signal,render:async()=>{renders++;return node;},invoke:async()=>{},subscribe:()=>()=>{},close:()=>life.abort()};
 const pane=withModClients(base,{component:'Pane',requestId:'images'});pane.subscribe(()=>changes++);
 const initial=await pane.render(10,5) as ModUiElement;assert.deepEqual(initial.props.source,{width:1,height:1,rgba});
 await pane.render(10,5);assert.equal(reads,1);
 const slow=graphics.blit({requestId:'images',key:'frame',source:{...raw,file:'slow'}});
 const fast=graphics.blit({requestId:'images',key:'frame',source:{...raw,file:'fast'}});
 const blue={width:1,height:1,rgba:Buffer.from([0,0,255,255]).toString('base64')};
 releases.get('fast')!(blue);assert.deepEqual(await fast,{});
 releases.get('slow')!({width:1,height:1,rgba});assert.deepEqual(await slow,{});
 assert.deepEqual((await pane.render(10,5) as ModUiElement).props.source,blue);
 assert.equal(renders,1);assert.equal(changes,1);
 const pending=graphics.blit({requestId:'images',key:'frame',source:{...raw,file:'late'}});
 pane.close();releases.get('late')!(blue);assert.ok((await pending).deny);assert.equal(changes,1);
});
test('unavailable external snapshots retain alt and never read paths in the synchronous renderer',async t=>{
 const life=new AbortController();t.after(()=>life.abort());const graphics=new ModGraphics(life.signal);
 const node=graphics.own(jsx('Image',{...props,columns:20,source:raw}),async()=>{throw Error('Denied');});
 const mounted=await graphics.mount(node,'image',life.signal,()=>{});
 assert.equal(renderModImage(mounted.node.props,20).join(''),'Unavailable');mounted.release();
 assert.ok((await graphics.blit({requestId:'image',key:'frame',source:raw})).deny);
});

test('portable Image uses native file gates and blit reloads a snapshot without running ui.render again',async t=>{
 const root=mkdtempSync(join(tmpdir(),'image-mod-')),life=new AbortController();
 t.after(()=>{life.abort();rmSync(root,{recursive:true,force:true});});
 mkdirSync(join(root,'.claude-plugin'));mkdirSync(join(root,'hooks'));
 writeFileSync(join(root,'.claude-plugin/plugin.json'),'{"name":"images"}');writeFileSync(join(root,'hooks/hooks.json'),'{"modules":["./register.mjs"]}');
 writeFileSync(join(root,'frame.rgb'),Buffer.from([255,0,0]));
 writeFileSync(join(root,'hooks/register.mjs'),`let draws=0;export function register(on){
 on('session.start',async($,e,next)=>{await $.command.register({name:'images'});await $.command.register({name:'image-frame'});return next(e)});
 on('command.run',{command:'images'},async($)=>{await $.ui.open({id:'images'});return{}});
 on('command.run',{command:'image-frame'},async($)=>{await $.ui.blit({requestId:'images',key:'frame',source:{file:'frame.rgb',format:'rgb',width:1,height:1}});return{}});
 on('ui.render',{component:'Pane'},($,e)=>{draws++;const{Box,Text,Image}=$.ui.resolve(e);return Box({children:[Text({children:'Draws '+draws}),Image({key:'frame',columns:1,rows:1,alt:'Unavailable',source:{file:'frame.rgb',format:'rgb',width:1,height:1}})]})});}`);
 const tools=new ToolRegistry();for(const tool of builtinTools)tools.register(tool);
 const host=new ExtensionHost(tools,root);let pane:ExtensionPane|undefined,denied=false,session='main';const paths:string[]=[];
 host.bind({mode:'tui',createToolContext:signal=>({cwd:root,tools,sessionId:session,signal,fsRoots:[],confirm:async()=>true,
   guardToolCall:call=>{if(call.name==='read_file'){paths.push(String(call.input.path));if(denied)throw Error('File access denied');}}}),
   ui:{...host.currentContext().ui,openPane:value=>{pane=value;},notify:()=>assert.fail('Image must not write into chat')}});
 await host.setBundle('images',api=>loadPluginMods(inspectPlugin(root),api,{},root,()=>({session_id:session}),life.signal));
 await host.emit('session_start',{reason:'startup'});await host.commands.get('images')!.run('',host.publicApi());
 const first=await pane!.render(20,5) as ModUiElement;
 const children=first.props.children as ModUiElement[];assert.deepEqual(children[1]!.props.source,{width:1,height:1,rgba});assert.ok(paths.length>0);assert.deepEqual([...new Set(paths)],['frame.rgb']);
 writeFileSync(join(root,'frame.rgb'),Buffer.from([0,0,255]));await host.commands.get('image-frame')!.run('',host.publicApi());
 const second=await pane!.render(20,5) as ModUiElement,updated=second.props.children as ModUiElement[];
 assert.equal(updated[0]!.props.children,'Draws 1');assert.equal((updated[1]!.props.source as any).rgba,Buffer.from([0,0,255,255]).toString('base64'));
 denied=true;writeFileSync(join(root,'frame.rgb'),Buffer.from([0,255,0]));await host.commands.get('image-frame')!.run('',host.publicApi());
 const deniedTree=await pane!.render(20,5) as ModUiElement;
 assert.equal((((deniedTree.props.children as ModUiElement[])[1]!.props.source) as any).rgba,Buffer.from([0,0,255,255]).toString('base64'));
 denied=false;session='different';const before=paths.length;
 await host.commands.get('image-frame')!.run('',host.publicApi());assert.equal(paths.length,before);
});
