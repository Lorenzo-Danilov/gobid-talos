import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ExtensionHost } from '../dist/extensions/loader.js';
import { ToolRegistry } from '../dist/tools/registry.js';
import { Session } from '../dist/core/session.js';
import { buildConfig } from '../dist/core/config.js';
import { hookToolContext } from '../dist/hooks/tool-context.js';
import { createWorkerCommandClient } from '../dist/gobidgroup/worker-command-client.js';

const root=mkdtempSync(join(tmpdir(),'worker-command-smoke-')),life=new AbortController();
try {
  const tools=new ToolRegistry(),host=new ExtensionHost(tools,root),worker=Session.create(join(root,'sessions'));
  const env={...process.env,HOME:root,TALOS_CONFIG_DIR:join(root,'config'),TALOS_NO_GLOBAL_CONFIG:'1'};
  const config=buildConfig({cwd:root,env,model:'fixture/model'});
  let parentCalls=0;
  host.bind({commandRunner:{sessionId:()=> 'parent',available:()=>true,presentation:()=>({isFullscreen:false,columns:80}),execute:async()=>{parentCalls++;return{};}}});
  await host.setBundle('fixture',api=>api.registerCommand({name:'owned',description:'Owned',mode:'local',run:async()=>{
    assert.equal(hookToolContext.getStore()?.sessionId,worker.id);return 'WORKER_ONLY';
  }}));
  const client=createWorkerCommandClient({host,hooks:host,session:worker,config:()=>config,env,skills:()=>[],prompts:()=>[],signal:life.signal,
    stopped:()=>false,roots:()=>[],trusted:true,run:async()=>{throw Error('Local command must not start a model');}});
  const ctx={cwd:root,sessionId:worker.id,signal:life.signal,commandClient:client,confirm:async()=>true};
  const result=tools.middleware.withOrigin({plugin:'smoke',tier:'user'},()=>tools.get('command_run').handler({command:'owned'},ctx));
  assert.equal(client.queue.pending,1);assert.equal(host.commandQueue.pending,0);
  await client.drain(life.signal);assert.match(String(await result),/WORKER_ONLY/);
  assert.match(JSON.stringify(worker.history()),/WORKER_ONLY/);assert.equal(parentCalls,0);
  life.abort();await assert.rejects(tools.get('command_run').handler({command:'owned'},ctx),/non attivo/);
  console.log('Worker command isolation: OK');
} finally {life.abort();rmSync(root,{recursive:true,force:true});}
