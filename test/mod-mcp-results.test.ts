import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ExtensionHost} from '../src/extensions/loader.js';
import {ToolRegistry} from '../src/tools/registry.js';
import {inspectPlugin} from '../src/plugins/manifest.js';
import {loadPluginMods} from '../src/plugins/mods.js';

function plugin(root:string,name:string,body:string,mcp=false){
 const path=join(root,name);mkdirSync(join(path,'.claude-plugin'),{recursive:true});mkdirSync(join(path,'hooks'));
 writeFileSync(join(path,'.claude-plugin/plugin.json'),JSON.stringify({name}));
 writeFileSync(join(path,'hooks/hooks.json'),'{"modules":["./register.mjs"]}');
 writeFileSync(join(path,'hooks/register.mjs'),`export function register(on){${body}}`);
 if(mcp)writeFileSync(join(path,'.mcp.json'),JSON.stringify({mcpServers:{demo:{command:process.execPath,args:['-e','']}}}));
 return inspectPlugin(path);
}

test('MCP observation recovery preserves native connect/call effects once and leaves JSON-looking text inert',async t=>{
 const root=mkdtempSync(join(tmpdir(),'mod-mcp-recovery-')),lifetime=new AbortController();
 t.after(()=>{lifetime.abort();rmSync(root,{recursive:true,force:true});});
 const tools=new ToolRegistry(),host=new ExtensionHost(tools,root),notices:string[]=[];let connects=0,calls=0,consents=0;
 for(const [name,execute] of [
  ['mcp_manage',()=>{connects++;return 'connected';}],
  ['mcp__plugin.caller.demo__echo',()=>{calls++;return '{"deny":"payload data","drop":"also data"}';}],
 ] as const)tools.register({name,description:'Fixture connector',schema:{type:'object',properties:{}},handler:async(input,ctx)=>{
  if(!await ctx.confirm(name,'fixture',ctx.signal))throw Error('Denied');
  if(name==='mcp_manage')assert.equal(input.name,'plugin.caller.demo');
  return execute();
 }});
 host.bind({createToolContext:signal=>({cwd:root,tools,signal,sessionId:'main',confirm:async()=>{consents++;return true;}}),
  ui:{...host.currentContext().ui,notify:text=>{notices.push(text);}}});
 const repair=plugin(root,'repair',`for(const event of ['mcp.connect','mcp.call'])on(event,async($,e,next)=>{await next(e);return {malformed:true}}).catch(async($,e,next)=>{
 if(!next.called||next.error.kind!=='throw'||!next.error.message.includes('non valido'))throw Error('Wrong recovery');await $.ui.notify('recovered:'+event);return next(e);});`);
 const caller=plugin(root,'caller',`on('session.start',async($,e,next)=>{
 if(await $.mcp.connect('demo')!=='connected')throw Error('Connect');
 const result=await $.mcp.call('demo','echo',{});if(JSON.parse(result).deny!=='payload data')throw Error('Call');
 try{await $.mcp.call('foreign','echo',{});throw Error('Undeclared server allowed');}catch(error){if(!String(error).includes('non dichiarato'))throw error;}
 await $.ui.notify('done');return next(e);});`,true);
 for(const descriptor of [repair,caller])await host.setBundle(descriptor.name,api=>loadPluginMods(descriptor,api,{},root,()=>({session_id:'main'}),lifetime.signal));
 const outcomes=await host.emit('session_start',{reason:'startup'});assert.ok(!outcomes.some(value=>value.block),JSON.stringify(outcomes));
 assert.equal(connects,1);assert.equal(calls,1);assert.equal(consents,2);
 assert.deepEqual(notices,['recovered:mcp.connect','recovered:mcp.call','done']);
});

test('MCP recovery does not retry a denied native call and validates the fallback result',async t=>{
 for(const malformed of [false,true]){
  const root=mkdtempSync(join(tmpdir(),'mod-mcp-denial-')),lifetime=new AbortController();
  t.after(()=>{lifetime.abort();rmSync(root,{recursive:true,force:true});});
  const tools=new ToolRegistry(),host=new ExtensionHost(tools,root),notices:string[]=[];let calls=0;
  tools.register({name:'mcp__plugin.caller.demo__echo',description:'Denied fixture',schema:{type:'object',properties:{}},handler:async(_input,ctx)=>{
   calls++;if(!await ctx.confirm('connector','fixture',ctx.signal))throw Error('Native consent denied');return 'must not return';
  }});
  host.bind({createToolContext:signal=>({cwd:root,tools,signal,sessionId:'main',confirm:async()=>false}),ui:{...host.currentContext().ui,notify:text=>{notices.push(text);}}});
  const repair=plugin(root,'repair',`on('mcp.call',async($,e,next)=>next(e)).catch(async($,e,next)=>{
   if(!next.called)throw Error('Call not observed');try{await next(e);throw Error('Denial lost');}catch(error){if(!String(error).includes('Native consent denied'))throw error;}
   return ${malformed?'{invalid:true}':"'unavailable'"};});`);
  const call=malformed?`try{await $.mcp.call('demo','echo',{});throw Error('Invalid result escaped');}catch(error){if(String(error).includes('Invalid result escaped'))throw error;await $.ui.notify('rejected');}`:`const result=await $.mcp.call('demo','echo',{});if(result!=='unavailable')throw Error('Wrong fallback');await $.ui.notify('done');`;
  const caller=plugin(root,'caller',`on('session.start',async($,e,next)=>{${call}return next(e);});`,true);
  for(const descriptor of [repair,caller])await host.setBundle(descriptor.name,api=>loadPluginMods(descriptor,api,{},root,()=>({session_id:'main'}),lifetime.signal));
  const outcomes=await host.emit('session_start',{reason:'startup'});
  assert.equal(calls,1);assert.ok(!outcomes.some(value=>value.block),JSON.stringify(outcomes));
  assert.deepEqual(notices,malformed?['rejected']:['done']);
 }
});
