import test from "node:test";
import assert from "node:assert/strict";
import { BackgroundCompletionCards } from "../src/tui/background-notice.js";
import { BackgroundManager } from "../src/core/background.js";
import { BottomInput } from "../src/tui/bottom-input.js";
import { makeSink } from "../src/tui/repl.js";
import { ReviewStore } from "../src/tui/review-store.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
import type { TuiTheme } from "../src/tui/branding.js";
const theme=new Proxy({}, {get:()=>(text:string)=>text}) as TuiTheme;

for(const noticeFirst of [true,false])for(const state of ["done","failed","killed"] as const)test(`completion and output read share one receipt (noticeFirst=${noticeFirst}, state=${state})`,()=>{
 const manager=new BackgroundManager(),task=manager.createTask("node task.js",{sessionId:"current",description:"Prepare brand assets"});
 manager.markDetached(task.id);manager.appendOutput(task.id,"first\nsecond\nthird\n");manager.finishTask(task.id,state,state==="done"?0:state==="failed"?7:undefined,state==="killed"?"timeout":undefined);
 const cards=new BackgroundCompletionCards(),review=new ReviewStore();review.begin("Merge completion");
 let output="";
 const present=()=>cards.present(task,theme,120,text=>{output+=text;});
 const input=new BottomInput({promptText:()=>">",footerLines:()=>[],hint:()=>"",completion:()=>null,onSubmit:async()=>{},onQuit:()=>{},review,
  onBackgroundCompletion:id=>id===task.id?present():false});
 const probe=input as unknown as {active:boolean;render():void};probe.active=true;probe.render=()=>{};
 const sink=makeSink(theme,()=>120,process.cwd(),{},input);
 const send=(event:Parameters<typeof sink>[0])=>{review.record(event);sink(event);};
 const before=input.logLength();
 try {
  if(noticeFirst)present();
  for(const id of ["read","read-again"]){
   send({type:"tool_call",call:{type:"tool_call",id,name:"bash_output",input:{id:task.id}}});
   send({type:"tool_result",result:{type:"tool_result",callId:id,output:`${task.id} [${state}${state==="done"?" · uscita 0":state==="failed"?" · uscita 7":""}]\nfirst\nsecond\nthird`,isError:state!=="done"}});
  }
  if(!noticeFirst)present();
  assert.equal((output.match(/talos-process:/g)??[]).length,1);
  assert.match(plainText(output),/Prepare brand assets/);assert.match(plainText(output),/3 (righe|lines)/);assert.doesNotMatch(plainText(output),new RegExp(task.id));
  assert.equal(input.logLength(),before,"the sink never adds a second generic process card");
  assert.equal(review.entries().length,2);assert.match(review.entries()[1]!.output!,/third/);
  for(const row of output.split("\n"))assert.ok(terminalWidth(row)<120);
 } finally {sink.close();input.setStatus(null);probe.active=false;}
});

test("completion cards keep separate commands and do not claim running or foreground results",()=>{
 const manager=new BackgroundManager(),cards=new BackgroundCompletionCards();let output="";
 const show=(task:ReturnType<BackgroundManager["createTask"]>)=>cards.present(task,theme,100,text=>{output+=text;});
 const a=manager.createTask("one"),b=manager.createTask("two"),c=manager.createTask("foreground");
 manager.markDetached(a.id);assert.equal(show(a),false);
 manager.finishTask(a.id,"done",0);manager.markDetached(b.id);manager.finishTask(b.id,"failed",2);manager.finishTask(c.id,"done",0);
 assert.equal(show(a),true);assert.equal(show(a),true);assert.equal(show(b),true);assert.equal(show(c),false);
 assert.equal((output.match(/talos-process:/g)??[]).length,2);
});
