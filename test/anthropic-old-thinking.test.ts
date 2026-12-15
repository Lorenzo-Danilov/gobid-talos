import {test} from 'node:test';
import assert from 'node:assert/strict';
import {toAnthropicMessages,closedTurnBoundary} from '../src/providers/anthropic.js';
import {nativeContentDigest} from '../src/core/native-content-digest.js';
import type {CompletionRequest,Message} from '../src/core/types.js';

const model='claude-fixture';
const assistant=(text:string,callId?:string):Message=>{
 const content=[{type:'text' as const,text},...(callId?[{type:'tool_call' as const,id:callId,name:'bash',input:{}}]:[])];
 const blocks:Record<string,unknown>[]=[{type:'thinking',thinking:'pensiero '+text,signature:'sig'},{type:'text',text},...(callId?[{type:'tool_use',id:callId,name:'bash',input:{}}]:[])];
 return {role:'assistant',content,nativeContent:{format:'anthropic',model,contentDigest:nativeContentDigest(content),blocks}};
};
const user=(text:string):Message=>({role:'user',content:[{type:'text',text}]});
const result=(callId:string):Message=>({role:'tool',content:[{type:'tool_result',callId,output:'ok'}]});
const req=(messages:Message[]):CompletionRequest=>({model,system:'',messages,tools:[],maxTokens:20,signal:new AbortController().signal});
const types=(api:unknown[])=>(api as {role:string;content:{type:string}[]}[]).filter(m=>m.role==='assistant').map(m=>m.content.map(b=>b.type).join(','));

const history=[user('primo'),assistant('a1','c1'),result('c1'),assistant('a2'),user('secondo'),assistant('b1','c2'),result('c2')];

const DROP={TALOS_DROP_OLD_THINKING:'1'};
const withDrop=<T>(fn:()=>T):T=>{const before=process.env.TALOS_DROP_OLD_THINKING;process.env.TALOS_DROP_OLD_THINKING='1';
 try{return fn();}finally{if(before===undefined)delete process.env.TALOS_DROP_OLD_THINKING;else process.env.TALOS_DROP_OLD_THINKING=before;}};

test('di default il ragionamento gia inviato resta: il turno precedente non cambia e la cache regge',()=>{
 assert.equal(closedTurnBoundary(history,{}),-1);
 const before=toAnthropicMessages(req(history.slice(0,4))) as unknown[], after=toAnthropicMessages(req(history)) as unknown[];
 assert.deepEqual(after.slice(0,before.length),before);
});

test('con TALOS_DROP_OLD_THINKING=1 il ragionamento dei turni chiusi non viene rimandato, quello del turno in corso si',()=>{
 assert.equal(closedTurnBoundary(history,DROP),4);
 assert.deepEqual(types(withDrop(()=>toAnthropicMessages(req(history)))),['text,tool_use','text','thinking,text,tool_use']);
 assert.equal(closedTurnBoundary(history,{...DROP,TALOS_KEEP_OLD_THINKING:'1'}),-1);
});

test('un tool_result non chiude il turno',()=>{
 assert.equal(closedTurnBoundary([user('x'),assistant('a','c'),result('c')],DROP),0);
});

test('un turno chiuso fatto solo di ragionamento non lascia messaggi assistant vuoti',()=>{
 const content:Message['content']=[];
 const onlyThinking:Message={role:'assistant',content,nativeContent:{format:'anthropic',model,contentDigest:nativeContentDigest(content),blocks:[{type:'thinking',thinking:'t',signature:'s'}]}};
 const api=withDrop(()=>toAnthropicMessages(req([user('a'),onlyThinking,user('b')]))) as {role:string;content:unknown[]}[];
 assert.ok(api.every(m=>m.content.length>0));
});
