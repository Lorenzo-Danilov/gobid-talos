import {test} from 'node:test';
import assert from 'node:assert/strict';
import {stdout} from 'node:process';
import {BottomInput} from '../src/tui/bottom-input.js';
import {ReviewStore} from '../src/tui/review-store.js';
test('band focus routes rapid arrows and pasted text without changing the composer draft',()=>{
 const keys:string[]=[],pastes:string[]=[];let toggles=0,submitted=0;
 const ui=new BottomInput({review:new ReviewStore(),promptText:()=>'> ',footerLines:()=>[],completion:()=>null,hint:()=>'',
 onSubmit:async()=>{submitted++},onQuit:()=>{},abovePrompt:{visible:true,frame:()=>['band'],
 key:(text,key)=>{keys.push(key.name??text);return key.name==='escape'?'close':undefined;},paste:text=>pastes.push(text),pointer:()=>true,scroll(){},toggle:()=>{toggles++}}});
 const p=ui as any;p.active=true;p.cols=()=>80;p.rows=()=>24;
 const write=stdout.write;stdout.write=(()=>true) as typeof stdout.write;
 try{
  p.feed('my draft\x18\t');p.feed('\x1b[B\x1b[B');p.feed('\x1b[200~pasted\x1b[201~');p.feed('\r');
  assert.deepEqual(keys,['down','down','return']);assert.deepEqual(pastes,['pasted']);assert.equal(p.buffer,'my draft');assert.equal(submitted,0);
  p.dispatchKey('',{name:'escape'});p.feed('!');assert.equal(p.buffer,'my draft!');
  p.feed('\x18\x01');assert.equal(toggles,1);
 }finally{ui.requestQuit();stdout.write=write;}
});
