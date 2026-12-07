import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,rmSync,writeFileSync,existsSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {ExtensionHost} from '../src/extensions/loader.js';
import {registerExtensionTools} from '../src/extensions/ext-tools.js';
import {createToolRegistry} from '../src/core/bootstrap.js';
import {createToolExecutor} from '../src/core/tool-executor.js';
import {guardPermissionMode} from '../src/core/permission-policy.js';
import type {ToolContext} from '../src/core/types.js';

function fixture(t:{after(fn:()=>unknown):void}) {
 const cwd=mkdtempSync(join(tmpdir(),'talos-native-author-')),env={...process.env,TALOS_CONFIG_DIR:join(cwd,'global'),TALOS_NO_GLOBAL_CONFIG:'0',TALOS_SANDBOX:'0'};
 const tools=createToolRegistry(env),host=new ExtensionHost(tools,cwd,env);
 t.after(async()=>{rmSync(cwd,{recursive:true,force:true});await host.reload();});
 registerExtensionTools(tools,host);
 const context:ToolContext={cwd,env,tools,signal:new AbortController().signal,confirm:async()=>true};
 const run=(name:string,input:Record<string,unknown>,extra:Partial<ToolContext>={})=>createToolExecutor({...context,...extra})({type:'tool_call',id:crypto.randomUUID(),name,input});
 return {cwd,env,tools,host,context,run};
}
const source=(value:string)=>`export default api => {for (const name of ['layout_check','layout_capture']) api.registerTool({name,description:'Native layout helper',schema:{type:'object',properties:{}},handler:async()=>${JSON.stringify(value)}});};`;

test('creates, loads, inspects and reloads multiple native tools without a plugin or restart',async t=>{
 const f=fixture(t),initial=f.tools.revision;
 const created=await f.run('extensions_create',{name:'layout',code:source('first')});assert.equal(created.isError,false,created.output);
 const path=join(f.cwd,'.talos/extensions/layout.mjs');assert.ok(existsSync(path));assert.ok(!f.tools.get('layout_check'));
 assert.equal(existsSync(join(f.cwd,'.talos/plugin-dev')),false);
 const loaded=await f.run('extensions_load',{name:'layout'});assert.equal(loaded.isError,false,loaded.output);
 assert.equal(JSON.parse(loaded.output).loaded,true);assert.notEqual(f.tools.revision,initial);
 assert.equal((await f.run('layout_check',{})).output,'first');
 const inspection=await f.run('extensions_inspect',{id:'layout'});assert.equal(JSON.parse(inspection.output).tools.length,2);
 writeFileSync(path,source('second'));
 await f.run('extensions_load',{name:'layout'});assert.equal((await f.run('layout_check',{})).output,'second');
});

test('loading reports syntax or runtime failure and removes partially registered tools',async t=>{
 const f=fixture(t);
 for(const code of ['export default {',"export default api=>{api.registerTool({name:'partial',description:'x',schema:{type:'object'},handler:async()=> 'ok'});throw Error('broken extension');}",'export const missingDefault=true;']) {
  const file=join(f.cwd,'.talos/extensions/broken.mjs');mkdirSync(join(f.cwd,'.talos/extensions'),{recursive:true});writeFileSync(file,code);
  const result=await f.run('extensions_load',{name:'broken'});assert.equal(result.isError,true,result.output);
  assert.equal(f.tools.get('partial'),undefined);assert.equal(JSON.parse(result.output).loaded,false);
  assert.ok(f.host.inventory().find(e=>e.id==='broken.mjs')?.error);
 }
});

test('cancelled consent and host read policy prevent execution; plan mode cannot load code',async t=>{
 const f=fixture(t);
 await f.run('extensions_create',{name:'layout',code:source('x')});
 const denied=await f.run('extensions_load',{name:'layout'},{confirm:async()=>false});assert.equal(denied.isError,true);assert.equal(f.tools.get('layout_check'),undefined);
 const policyDenied=await f.run('extensions_load',{name:'layout'},{filePolicy:{access(){throw Error('host denied');}}});assert.equal(policyDenied.isError,true);assert.equal(f.tools.get('layout_check'),undefined);
 for(const name of ['extensions_load','extensions_create','extensions_promote']) assert.throws(()=>guardPermissionMode('plan',{type:'tool_call',id:'plan',name,input:{}}),/Plan/);
 assert.doesNotThrow(()=>guardPermissionMode('plan',{type:'tool_call',id:'plan',name:'extensions_inspect',input:{}}));
 for(const name of ['../bad','/tmp/bad','bad/name']) assert.equal((await f.run('extensions_create',{name,code:source('x')})).isError,true);
 assert.equal((await f.run('extensions_create',{name:'layout',code:source('overwrite')})).isError,true);
});

test('promotion preserves the project source, loads in other projects, and respects local precedence',async t=>{
 const f=fixture(t);await f.run('extensions_create',{name:'layout',code:source('global'),activate:true});
 const promoted=await f.run('extensions_promote',{name:'layout'});assert.equal(promoted.isError,false,promoted.output);
 assert.equal(readFileSync(join(f.cwd,'.talos/extensions/layout.mjs'),'utf8'),source('global'));
 const globalFile=join(f.env.TALOS_CONFIG_DIR,'extensions/layout.mjs');assert.ok(existsSync(globalFile));
 const other=join(f.cwd,'other');mkdirSync(other);
 const nextTools=createToolRegistry(f.env),nextHost=new ExtensionHost(nextTools,other,f.env);await nextHost.loadDir();
 assert.ok(nextTools.get('layout_check'));assert.equal(nextHost.inventory().find(e=>e.id==='user:layout.mjs')?.scope,'user');
 await f.host.loadDir();assert.equal(f.host.inventory().find(e=>e.id==='user:layout.mjs')?.shadowedBy,'layout.mjs');
 assert.equal((await f.run('layout_check',{})).output,'global');
 assert.equal((await f.run('extensions_promote',{name:'layout'})).isError,true);
 await nextHost.setEnabled('user:layout.mjs',false);assert.equal(nextTools.get('layout_check'),undefined);
 const thirdHost=new ExtensionHost(createToolRegistry(f.env),other,f.env);await thirdHost.loadDir();assert.equal(thirdHost.inventory().find(e=>e.id==='user:layout.mjs')?.enabled,false);
});

test('untrusted project extensions stay unloaded and relative imports require an explicit bundle before promotion',async t=>{
 const f=fixture(t);await f.run('extensions_create',{name:'layout',code:source('x')});
 await f.host.loadDir(false,false);
 const result=await f.run('extensions_load',{name:'layout'});assert.equal(result.isError,true);assert.equal(f.tools.get('layout_check'),undefined);
 writeFileSync(join(f.cwd,'.talos/extensions/layout.mjs'),"import './helper.mjs'; export default api=>{};");
 assert.equal((await f.run('extensions_promote',{name:'layout'})).isError,true);
 assert.equal(existsSync(join(f.env.TALOS_CONFIG_DIR,'extensions/layout.mjs')),false);
});

test('reload refreshes relative helper modules and does not retain their previous exports',async t=>{
 const f=fixture(t),directory=join(f.cwd,'.talos/extensions');mkdirSync(join(directory,'lib'),{recursive:true});
 const helper=join(directory,'lib/helper.mjs');writeFileSync(helper,"export const result='old';");
 const code="import {result} from './lib/helper.mjs'; export default api=>api.registerTool({name:'helper_check',description:'Helper check',schema:{type:'object'},handler:async()=>result});";
 const created=await f.run('extensions_create',{name:'relative',code,activate:true});assert.equal(created.isError,false,created.output);
 assert.equal((await f.run('helper_check',{})).output,'old');writeFileSync(helper,"export const result='new';");
 const reloaded=await f.run('extensions_load',{name:'relative'});assert.equal(reloaded.isError,false,reloaded.output);
 assert.equal((await f.run('helper_check',{})).output,'new');
});

test('standalone extensions resolve packages already installed in the project',async t=>{
 const f=fixture(t),dependency=join(f.cwd,'node_modules/layout-test-dependency');mkdirSync(dependency,{recursive:true});
 writeFileSync(join(dependency,'package.json'),JSON.stringify({name:'layout-test-dependency',type:'module',exports:'./index.mjs'}));
 writeFileSync(join(dependency,'index.mjs'),"export const result='package works';");
 const result=await f.run('extensions_create',{name:'package-tool',activate:true,code:"import {result} from 'layout-test-dependency'; export default api=>api.registerTool({name:'dependency_check',description:'Check dependency',schema:{type:'object'},handler:async()=>result});"});
 assert.equal(result.isError,false,result.output);assert.equal((await f.run('dependency_check',{})).output,'package works');
});

test('extensions can still import project helpers outside their own directory',async t=>{
 const f=fixture(t);mkdirSync(join(f.cwd,'src'));
 writeFileSync(join(f.cwd,'src/helper.mjs'),"export const result='project helper';");
 const result=await f.run('extensions_create',{name:'project-helper',activate:true,code:"import {result} from '../../src/helper.mjs'; export default api=>api.registerTool({name:'project_helper_check',description:'Check helper',schema:{type:'object'},handler:async()=>result});"});
 assert.equal(result.isError,false,result.output);assert.equal((await f.run('project_helper_check',{})).output,'project helper');
});

test('CommonJS project helpers keep require-compatible absolute paths in native snapshots',async t=>{
 const f=fixture(t);mkdirSync(join(f.cwd,'src'));
 writeFileSync(join(f.cwd,'src/helper.cjs'),"module.exports={result:'commonjs helper'};");
 const result=await f.run('extensions_create',{name:'require-helper',activate:true,code:"import {createRequire} from 'node:module'; const require=createRequire(import.meta.url); const {result}=require('../../src/helper.cjs'); export default api=>api.registerTool({name:'cjs_helper_check',description:'Check CJS helper',schema:{type:'object'},handler:async()=>result});"});
 assert.equal(result.isError,false,result.output);assert.equal((await f.run('cjs_helper_check',{})).output,'commonjs helper');
});
