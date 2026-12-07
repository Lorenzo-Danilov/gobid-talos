import {test} from 'node:test';
import assert from 'node:assert/strict';
import {THINKING_PHRASES,ThinkingRotation,THINKING_DELAY_MS,THINKING_ROTATION_MS,isThinking} from '../src/tui/thinking-phrases.js';
import {BottomInput} from '../src/tui/bottom-input.js';
import {plainText} from '../src/tui/terminal-text.js';

test('thinking catalog contains exactly 2000 distinct readable labels including the requested style',()=>{
 assert.equal(THINKING_PHRASES.length,2000);assert.equal(new Set(THINKING_PHRASES).size,2000);
 for(const label of ['Vibing','Computing','Playing tennis with code','Sparring with syntax'])assert.ok(THINKING_PHRASES.includes(label));
 assert.ok(THINKING_PHRASES.every(label=>label.trim()===label&&/^[ -~]+$/.test(label)&&label.length<=60));
});
test('long thinking rotates quietly on stable time slots and stops immediately for actual work',()=>{
 const rotation=new ThinkingRotation(()=>0);rotation.observe(true,0);
 assert.equal(rotation.label('Thinking',THINKING_DELAY_MS-1),'Thinking');
 const first=rotation.label('Thinking',THINKING_DELAY_MS);assert.equal(first,'Vibing');
 assert.equal(rotation.label('Thinking',THINKING_DELAY_MS+THINKING_ROTATION_MS-1),first);
 const second=rotation.label('Thinking',THINKING_DELAY_MS+THINKING_ROTATION_MS);assert.notEqual(second,first);
 rotation.observe(true,THINKING_DELAY_MS+THINKING_ROTATION_MS);assert.equal(rotation.label('Thinking',THINKING_DELAY_MS+THINKING_ROTATION_MS+1),second);
 rotation.observe(false,20000);assert.equal(rotation.label('Preparing file',999999),'Preparing file');
 rotation.observe(true,1000000);assert.ok(![first,second].includes(rotation.label('Thinking',1000000+THINKING_DELAY_MS)));
});
test('randomized traversal visits all 2000 labels before repeating without per-frame randomness',()=>{
 let calls=0;const rotation=new ThinkingRotation(()=>{calls++;return .372;});rotation.observe(true,0);
 const seen=new Set<string>();for(let slot=0;slot<2000;slot++)seen.add(rotation.label('Thinking',THINKING_DELAY_MS+slot*THINKING_ROTATION_MS));
 assert.equal(seen.size,2000);assert.equal(calls,2);
});
test('concrete activity and ordinary waiting never trigger playful thinking labels',()=>{
 assert.equal(isThinking({active:true,tokens:1,estimated:true,phase:'tool'},'Preparing program'),false);
 assert.equal(isThinking({active:true,tokens:1,estimated:true,phase:'text'},'Thinking'),false);
 assert.equal(isThinking({active:true,tokens:0,estimated:false,phase:'waiting'},'Thinking'),false);
 assert.equal(isThinking({active:true,tokens:0,estimated:false,phase:'waiting'},'ragiono…'),true);
 assert.equal(isThinking(null,'Working'),false);assert.equal(isThinking(null,null),false);
});
test('status rotates only its thinking label while tokens and subsequent file preparation remain intact',()=>{
 const input=new BottomInput({promptText:()=>'>',footerLines:()=>[],completion:()=>null,hint:()=>'',onSubmit:async()=>{},onQuit(){}});
 const probe=input as unknown as {statusLabel:string;statusLine():string;displayCols():number};probe.statusLabel='Thinking';probe.displayCols=()=>120;
 const original=Date.now;let now=0;Date.now=()=>now;
 try{
  input.setGenerationProgress({phase:'reasoning',active:true,tokens:321,estimated:true,activity:'Thinking'});
  assert.match(plainText(probe.statusLine()),/Thinking/);now=THINKING_DELAY_MS+1;
  const playful=plainText(probe.statusLine());assert.ok(THINKING_PHRASES.some(label=>playful.includes(label)));assert.match(playful,/~321 token output/);
  input.setGenerationProgress({phase:'tool',active:true,tokens:500,estimated:true,activity:'Preparing file · src/a.ts'});now+=60000;
  assert.match(plainText(probe.statusLine()),/Preparing file · src\/a.ts/);input.setGenerationProgress(null);
  assert.match(plainText(probe.statusLine()),/Thinking/);
 }finally{Date.now=original;}
});
