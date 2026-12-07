import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';import {join} from 'node:path';
import {ToolRegistry} from '../dist/tools/registry.js';
import {ExtensionHost} from '../dist/extensions/loader.js';
import {ProviderRegistry} from '../dist/providers/registry.js';
import {registerModServices} from '../dist/tools/mod-services.js';
import {buildConfig} from '../dist/core/config.js';
import {loadPluginMods} from '../dist/plugins/mods.js';
import {inspectPlugin} from '../dist/plugins/manifest.js';
import {composeModPrompt} from '../dist/plugins/mod-prompt-lifecycle.js';
const root=mkdtempSync(join(tmpdir(),'mod-stream-node-')),life=new AbortController();
try{
 const tools=new ToolRegistry(),providers=new ProviderRegistry(),config=buildConfig({cwd:root,env:{HOME:root,TALOS_CONFIG_DIR:join(root,'config'),TALOS_NO_GLOBAL_CONFIG:'1'}});
 registerModServices(tools,()=>providers,()=>config);
 const host=new ExtensionHost(tools,root),notices=[];
 host.bind({createToolContext:signal=>({cwd:root,tools,signal,sessionId:'smoke',confirm:async()=>true}),ui:{...host.currentContext().ui,notify:text=>notices.push(text)}});
 mkdirSync(join(root,'.claude-plugin'));mkdirSync(join(root,'hooks'));
 writeFileSync(join(root,'.claude-plugin/plugin.json'),'{"name":"smoke"}');writeFileSync(join(root,'hooks/hooks.json'),'{"modules":["./register.mjs"]}');
 writeFileSync(join(root,'hooks/register.mjs'),`export function register(on){
  on('process.spawn',async function*($,e,next){for await(const chunk of next(e))yield {...chunk,text:chunk.text.toUpperCase()}});
  on('session.start',async($,e,next)=>{let text='';for await(const chunk of $.process.spawn({argv:[${JSON.stringify(process.execPath)},'-e',"process.stdout.write('stream')"]}))text+=chunk.text;await $.ui.notify(text);return next(e)}).catch(async($,e,next)=>{await $.ui.notify(next.error.message);return next(e)});
  on('prompt.section',async($,e,next)=>next({...e,text:e.text+' SECTION'}));
 }`);
 await host.setBundle('smoke',api=>loadPluginMods(inspectPlugin(root),api,{},root,()=>({session_id:'smoke'}),life.signal));
 await host.emit('session_start',{reason:'startup'});assert.deepEqual(notices,['STREAM']);
 const composed=await composeModPrompt(tools.middleware,{model:'fixture/model',system:'BASE',surfaces:[],tools:[]},life.signal);assert.equal(composed.system,'BASE SECTION');
 await host.setBundle('smoke',null);assert.equal(tools.middleware.has('prompt.section'),false);
 console.log('Node mod streams, prompt composition and unload: OK');
}finally{life.abort();rmSync(root,{recursive:true,force:true});}
