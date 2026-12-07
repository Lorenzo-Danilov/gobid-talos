import{test}from'node:test';import assert from'node:assert/strict';import{BottomInput}from'../src/tui/bottom-input.js';import{MiddlewareRegistry}from'../src/extensions/middleware.js';import{promptLifecycleEvent}from'../src/plugins/mod-prompt-lifecycle.js';
test('prompt.edit rewrites real composer edits without overwriting a newer draft',async()=>{
 let release!:(value:{text:string;cursor:number})=>void;
 const pending=new Promise<{text:string;cursor:number}>(resolve=>{release=resolve;});
 const ui=new BottomInput({promptText:()=>'> ',footerLines:()=>[],completion:()=>null,hint:()=>'',onSubmit:async()=>{},onQuit(){},onPromptEdit:()=>pending});
 const probe=ui as unknown as {buffer:string;cursor:number;edit(fn:()=>void):void;render():void};probe.render=()=>{};
 probe.edit(()=>{probe.buffer='a';probe.cursor=1;});probe.buffer='newer';probe.cursor=5;release({text:'STALE',cursor:5});await new Promise(resolve=>setImmediate(resolve));assert.equal(probe.buffer,'newer');
 const registry=new MiddlewareRegistry(),life=new AbortController();
 registry.register('prompt.edit',(e,next)=>next({...e,inputText:String(e.inputText).toUpperCase()}),{plugin:'edit',signal:life.signal});
 const result=await promptLifecycleEvent(registry,'prompt.edit',{text:'ab',cursor:1,start:1,end:1,inputText:'c',origin:{kind:'composer'}},life.signal);
 assert.deepEqual(result,{text:'aCb',cursor:2});life.abort();
});

test('composer arrows preserve cursor position without invoking text rewrite hooks',async()=>{
 let edits=0;
 const ui=new BottomInput({promptText:()=>'> ',footerLines:()=>[],completion:()=>null,hint:()=>'',onSubmit:async()=>{},onQuit(){},
  onPromptEdit:async event=>{edits++;return{text:event.text.slice(0,event.start)+event.inputText+event.text.slice(event.end),cursor:event.start+event.inputText.length};}});
 const probe=ui as unknown as {active:boolean;buffer:string;cursor:number;render():void;feed(text:string):void};
 probe.active=true;probe.render=()=>{};probe.buffer='hello world';probe.cursor=11;
 probe.feed('\x1b[D\x1b[D');await new Promise(resolve=>setImmediate(resolve));
 assert.equal(probe.cursor,9);assert.equal(edits,0);
 probe.feed('!');await new Promise(resolve=>setImmediate(resolve));assert.equal(probe.buffer,'hello wor!ld');assert.equal(probe.cursor,10);assert.equal(edits,1);
 probe.feed('\x1b[C');await new Promise(resolve=>setImmediate(resolve));assert.equal(probe.cursor,11);assert.equal(edits,1);
});

test('composer mouse click sets the insertion position and subsequent typing stays there',async()=>{
 const ui=new BottomInput({promptText:()=>'> ',footerLines:()=>[],completion:()=>null,hint:()=>'',onSubmit:async()=>{},onQuit(){},
  onPromptEdit:async event=>({text:event.text.slice(0,event.start)+event.inputText+event.text.slice(event.end),cursor:event.start+event.inputText.length})});
 const probe=ui as unknown as {active:boolean;buffer:string;cursor:number;render():void;feed(text:string):void;liveStartRow:number;lastLayout:unknown};
 probe.active=true;probe.render=()=>{};probe.buffer='hello world';probe.cursor=11;probe.liveStartRow=10;
 probe.lastLayout={inputStart:2,inputRows:1,prefixCols:3,rowStarts:[0],rowLengths:[11],questionStart:0,questionRows:0};
 probe.feed('\x1b[<0;7;12M\x1b[<0;7;12m');assert.equal(probe.cursor,3);
 probe.feed('!');await new Promise(resolve=>setImmediate(resolve));assert.equal(probe.buffer,'hel!lo world');assert.equal(probe.cursor,4);
});

test('composer up/down navigate wrapped and explicit rows without treating repeated arrows as scrolling',()=>{
 const ui=new BottomInput({promptText:()=>'> ',footerLines:()=>[],completion:()=>null,hint:()=>'',onSubmit:async()=>{},onQuit(){}});
 const probe=ui as unknown as {active:boolean;buffer:string;cursor:number;scrollOffset:number;render():void;feed(text:string):void;lastLayout:unknown};
 probe.active=true;probe.render=()=>{};probe.buffer='abc\ndefgh\nijk';probe.cursor=12;probe.lastLayout={textWidth:20};
 probe.feed('\x1b[A');assert.equal(probe.cursor,6);
 probe.feed('\x1b[A');assert.equal(probe.cursor,2);assert.equal(probe.scrollOffset,0);
 probe.feed('\x1b[B');assert.equal(probe.cursor,6);
});
