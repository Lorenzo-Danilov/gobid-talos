import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';import{tmpdir}from'node:os';import{join}from'node:path';
import {Session} from '../dist/core/session.js';
import {ToolRegistry} from '../dist/tools/registry.js';
import {ProviderRegistry} from '../dist/providers/registry.js';
import {appendSessionObserved,compactSessionObserved} from '../dist/core/session-append.js';
import {modSessionAppend} from '../dist/tools/mod-session-append.js';
import {modSessionCount} from '../dist/tools/mod-session-count.js';
const root=mkdtempSync(join(tmpdir(),'session-runtime-node-')),life=new AbortController();
try{
 const session=Session.create(root),tools=new ToolRegistry(),providers=new ProviderRegistry();let counts=0;
 providers.register({id:'fixture',models:['model'],complete:async()=>{throw Error('Unexpected generation');},countTokens:async()=>{counts++;return 42;}});
 const ctx={cwd:root,tools,signal:life.signal,sessionId:session.id,confirm:async()=>true,appendSessionNote:(id,message)=>session.append(message,id),
  get modelContext(){return{model:'fixture/model',system:'Instructions',messages:session.history(),window:1000,sources:{memoryFiles:[{path:'/loaded/AGENTS.md',type:'Project',text:'Loaded'}],agents:[]}};}};
 tools.middleware.register('session.append',async(e,next)=>{if(e.door==='note')return next(e);return next({...e,message:{...e.message,content:e.message.content.map(block=>block.type==='text'?{...block,text:block.text+' OBSERVED'}:block)}});},{plugin:'observer',signal:life.signal});
 await appendSessionObserved(session,{role:'user',content:[{type:'text',text:'Prompt'}]},ctx);
 assert.match(JSON.stringify(session.history()),/OBSERVED/);
 await tools.middleware.withOrigin({plugin:'smoke',tier:'user'},()=>modSessionAppend.handler({message:{type:'system',content:[{type:'text',text:'NOTICE_ONLY'}]}},ctx));
 assert.match(JSON.stringify(session.nodeChain()),/NOTICE_ONLY/);assert.doesNotMatch(JSON.stringify(session.history()),/NOTICE_ONLY/);
 const result=JSON.parse(String(await modSessionCount(()=>providers,()=> 'fixture/model').handler({},ctx)));
 assert.equal(result.breakdown.measurement.kind,'provider');assert.equal(counts,5);assert.equal(result.breakdown.memoryFiles.length,1);
 const first=session.nodeChain()[0].id;
 await compactSessionObserved(session,'Summary',first,100,ctx);assert.ok(session.lastCompaction.uuid);assert.match(session.lastCompaction.summary,/OBSERVED/);
 assert.equal(Session.load(root,session.id).lastCompaction.uuid,session.lastCompaction.uuid);
 console.log('Native session append, notices, compaction and provider count: OK');
}finally{life.abort();rmSync(root,{recursive:true,force:true});}
