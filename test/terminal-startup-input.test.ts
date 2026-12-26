import test from "node:test";
import assert from "node:assert/strict";
import {stdin,stdout} from "node:process";
import {setTimeout as delay} from "node:timers/promises";
import {BottomInput} from "../src/tui/bottom-input.js";
function fixture(t:{after(fn:()=>void):void}){
 const input=new BottomInput({promptText:()=>"> ",footerLines:()=>[],hint:()=>"",completion:()=>null,onSubmit:async()=>{},onQuit:()=>{}});
 const probe=input as unknown as {active:boolean;buffer:string;render():void;feed(text:string,flush?:boolean):void;inputActivatedAt:number;terminalFocus(focused:boolean):void;running:boolean;runAbort:AbortController};
 probe.active=true;probe.render=()=>{};t.after(()=>{probe.active=false;input.requestQuit();});return {input,probe};
}
test("delayed focus and ANSI report fragments stay out of a rapidly typed prompt",async t=>{
 const {probe}=fixture(t),focus:boolean[]=[];probe.terminalFocus=focused=>{focus.push(focused);};
 probe.feed("hello\x1b[");await delay(70);probe.feed("I world\x1b[?10");await delay(70);probe.feed("04;1$y\x1b[6m!");
 assert.equal(probe.buffer,"hello world!");assert.deepEqual(focus,[true]);
 probe.feed("\x1b[");await delay(70);probe.feed("O\x1b[Iagain");assert.equal(probe.buffer,"hello world!again");assert.deepEqual(focus,[true,false,true]);
});
test("startup gives a split Escape prefix time to complete, while literal bracketed text remains editable",async t=>{
 const {probe}=fixture(t);probe.inputActivatedAt=Date.now();
 probe.feed("\x1b");await delay(55);probe.feed("[Ityped quickly");assert.equal(probe.buffer,"typed quickly");
 probe.feed(" [I6m[O[O");assert.equal(probe.buffer,"typed quickly [I6m[O[O");
});
test("input is attached before startup reports and UTF-8 byte fragments are decoded as whole characters",async t=>{
 const overrides:[object,string,unknown][]=[[stdin,"isTTY",true],[stdout,"isTTY",true],[stdin,"setRawMode",()=>stdin],[stdin,"resume",()=>stdin],[stdin,"pause",()=>stdin]];
 const saved=overrides.map(([target,key])=>Object.getOwnPropertyDescriptor(target,key));
 overrides.forEach(([target,key,value])=>Object.defineProperty(target,key,{configurable:true,value}));
 const original=stdout.write;let enabled=0;
 const input=new BottomInput({promptText:()=>"> ",footerLines:()=>[],hint:()=>"",completion:()=>null,onSubmit:async()=>{},onQuit:()=>{}});
 const probe=input as unknown as {buffer:string;render():void};probe.render=()=>{};
 stdout.write=((chunk:unknown)=>{
  if(String(chunk).includes("\x1b[?1004h")) {
   enabled++;stdin.emit("data",Buffer.from("\x1b[I"));
   const data=Buffer.from(enabled===1?"già 日本語":" resumed");
   for(const byte of data)stdin.emit("data",Buffer.from([byte]));
  }
  return true;
 }) as typeof stdout.write;
 t.after(()=>{input.requestQuit();stdout.write=original;overrides.forEach(([target,key],index)=>{if(saved[index])Object.defineProperty(target,key,saved[index]!);else Reflect.deleteProperty(target,key);});});
 const pending=input.start();assert.equal(probe.buffer,"già 日本語");
 input.pause();input.resume();assert.equal(probe.buffer,"già 日本語 resumed");
 input.requestQuit();await pending;
});

test("queued terminal data wins over an expired Escape timer after a blocked event loop",async t=>{
 const {probe}=fixture(t);probe.feed("\x1b");
 setTimeout(()=>probe.feed("[Ikept"),50);
 const deadline=Date.now()+80;while(Date.now()<deadline){}
 await delay(100);
 assert.equal(probe.buffer,"kept");
});
