import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {appendBlock,appendRow,rewriteAppendContent,appendSessionObserved} from '../src/core/session-append.js';
import {Session} from '../src/core/session.js';
import {ToolRegistry} from '../src/tools/registry.js';
import type {ContentPart,Message} from '../src/core/types.js';
const content=():ContentPart[]=>[
 {type:'thinking',thinking:'provider-visible thinking',signature:'signed-original'},
 {type:'text',text:'Answer'},
 {type:'future_provider_kind',payload:{opaque:['original',1]}},
] as unknown as ContentPart[];

test('session projection preserves thinking signatures and unknown fields without treating them as text',()=>{
 const original=content(),row=appendRow({role:'assistant',content:original});
 assert.deepEqual(row.content,original);
 const projected=appendBlock(original[2]!);(projected.payload as {opaque:unknown[]}).opaque[0]='changed';
 assert.deepEqual(appendBlock(original[2]!).payload,{opaque:['original',1]});
});

test('append rewrites restore omitted or modified opaque blocks in original slots',()=>{
 const original=content();
 for(const proposed of [
  [{type:'text',text:'Rewritten'}],
  [{type:'future_provider_kind',payload:'forged'},{type:'text',text:'Rewritten'},{type:'thinking',thinking:'changed',signature:'forged'}],
 ]){
  const result=rewriteAppendContent(original,proposed);
  assert.deepEqual(result,[original[0],{type:'text',text:'Rewritten'},original[2]]);
 }
 assert.throws(()=>rewriteAppendContent(original,[{type:'injected_kind',value:'new'}]),/non appartenente/);
});

test('opaque native rows survive middleware rewriting and a real session reload exactly once',async t=>{
 const root=mkdtempSync(join(tmpdir(),'session-opaque-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const session=Session.create(root),tools=new ToolRegistry(),signal=new AbortController().signal;
 tools.middleware.register('session.append',async(input,next)=>{
  const row=input.message as Record<string,unknown>;
  assert.equal((row.content as {type:string}[])[0]!.type,'thinking');
  return next({...input,message:{...row,content:[{type:'text',text:'Rewritten'}]}});
 },{plugin:'rewrite',signal});
 const message:Message={role:'assistant',content:content()};
 await appendSessionObserved(session,message,{cwd:root,tools,signal,confirm:async()=>false},{id:'opaque-row'});
 const loaded=Session.load(root,session.id);assert.equal(loaded.history().length,1);
 assert.deepEqual(loaded.history()[0]?.content,[message.content[0],{type:'text',text:'Rewritten'},message.content[2]]);
 assert.equal(appendRow(loaded.history()[0]!).content instanceof Array,true);
});
