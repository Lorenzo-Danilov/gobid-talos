import {test} from 'node:test';
import assert from 'node:assert/strict';
import {validateModResult} from '../src/plugins/mod-results.js';
const validate=(value:unknown)=>validateModResult('store.get',{},value);

test('store observations accept JSON data, missing keys, shared references and control-shaped values',()=>{
 const shared={value:'same'};
 for(const value of [undefined,null,true,3,'text',[],{}, {deny:'data',drop:7,nested:{deny:false}},[shared,shared],Object.assign(Object.create(null),{value:1})])
  assert.doesNotThrow(()=>validate(value));
});

test('store observations reject non-JSON replacements without executing accessors or toJSON',()=>{
 let executed=0;const getter=Object.defineProperty({},'secret',{enumerable:true,get(){executed++;return 'private';}});
 const cycle:Record<string,unknown>={};cycle.self=cycle;
 for(const value of [NaN,Infinity,1n,()=>1,Symbol('x'),{value:undefined},[undefined],new Array(1),new Date(),new Map(),cycle,getter,{toJSON(){executed++;return 'private';}}])
  assert.throws(()=>validate(value),/store.get non valido/);
 assert.equal(executed,0);
});

test('store observations bound depth, item count and encoded UTF-8 size',()=>{
 let deep:unknown=null;for(let n=0;n<130;n++)deep={child:deep};
 for(const value of [deep,Array(200001).fill(0),'é'.repeat(3*1024*1024),'\0'.repeat(1024*1024),Array(50).fill('x'.repeat(100000))])
  assert.throws(()=>validate(value),/store.get non valido/);
 assert.doesNotThrow(()=>validate('x'.repeat(150000)));
});
