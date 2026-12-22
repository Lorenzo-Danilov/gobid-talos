import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ReasoningTranscript,visibleReasoning} from '../src/tui/reasoning-transcript.js';
import {Session} from '../src/core/session.js';
import {replaySession,resumeReplay} from '../src/tui/session-replay.js';
import {BottomInput} from '../src/tui/bottom-input.js';
import {plainText} from '../src/tui/terminal-text.js';
import type {Message} from '../src/core/types.js';
import type {TuiTheme} from '../src/tui/branding.js';
const theme=new Proxy({},{get:()=> (text:string)=>text}) as TuiTheme;
function fixture(){
 const lines:string[]=[],folds:{start:number;end:number;summary:string;expanded:boolean;open:boolean}[]=[];
 const control={write(text:string){lines.push(...text.replace(/\n+$/,'').split('\n'));},logLength:()=>lines.length,setLogLine(index:number,text:string){lines[index]=text;},
  openFold(start:number,summary:string){folds.push({start,end:start,summary,expanded:false,open:true});return folds.length-1;},
  updateFold(id:number,end:number,summary:string){Object.assign(folds[id]!,{end,summary,open:false});},
  updateFoldSummary(id:number,summary:string){folds[id]!.summary=summary;},closeFold(id:number,summary?:string){Object.assign(folds[id]!,{end:lines.length,summary,open:false});}};
 return{lines,folds,control};
}
test('live reasoning is compact, updates one fold and retains received text for expansion',()=>{
 const f=fixture(),block=new ReasoningTranscript(f.control,theme,()=>80,true);
 block.append('Compare the two implementations.\n');block.flush();assert.equal(f.folds.length,1);assert.equal(f.folds[0]!.open,false);assert.equal(f.folds[0]!.expanded,false);
 block.append('Then check error handling and cancellation.');block.flush();assert.equal(f.folds.length,1);assert.match(f.folds[0]!.summary,/Ragionamento|Thinking/);
 block.finish();assert.equal(f.folds[0]!.open,false);assert.match(f.lines.join('\n'),/error handling and cancellation/);
 assert.doesNotMatch(f.folds[0]!.summary,/streaming|in corso/);
});
test('very long reasoning splits into bounded folds and preserves terminal-safe output',()=>{
 const f=fixture(),block=new ReasoningTranscript(f.control,theme,()=>80,true);
 block.append('a'.repeat(64001)+'\x1b[31mTAIL');block.finish();assert.equal(f.folds.length,2);assert.match(plainText(f.lines.join('\n')),/TAIL/);
 assert.doesNotMatch(f.lines.join('\n'),/\x1b\[31m/);
});
test('native reasoning extraction excludes all signatures, ciphertext and redacted blocks',()=>{
 const message:Message={role:'assistant',content:[],nativeContent:{format:'anthropic',model:'fixture',contentDigest:'x',blocks:[
  {type:'thinking',thinking:'Visible summary',signature:'PRIVATE_SIGNATURE'},
  {type:'redacted_thinking',thinking:'MUST_NOT_SHOW',data:'CIPHERTEXT'}]}};
 assert.equal(visibleReasoning(message),'Visible summary');
 assert.equal(visibleReasoning({...message,nativeContent:{...message.nativeContent!,format:'responses',blocks:[{type:'reasoning',encrypted_content:'CIPHERTEXT',summary:[{type:'summary_text',text:'Summary only'}]}]}}),'Summary only');
 assert.equal(visibleReasoning({...message,nativeContent:{...message.nativeContent!,format:'gemini',blocks:[{thought:true,text:'First '},{thought:true,text:'second',thoughtSignature:'PRIVATE_SIGNATURE'},{text:'Final answer'}]}}),'First second');
});
test('resume restores a collapsed reasoning block separately from the final answer without changing history',t=>{
 const root=mkdtempSync(join(tmpdir(),'talos-reasoning-resume-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const session=Session.create(root,'reasoning');session.append({role:'assistant',content:[{type:'text',text:'FINAL_ANSWER'}],nativeContent:{format:'anthropic',model:'fixture',contentDigest:'x',blocks:[{type:'thinking',thinking:'VISIBLE_SUMMARY\nSECOND_LINE',signature:'PRIVATE_SIGNATURE'},{type:'redacted_thinking',data:'PRIVATE_ENCRYPTED'}]}});
 const input=new BottomInput({promptText:()=>'>',footerLines:()=>[],hint:()=>'',completion:()=>null,onSubmit:async()=>{},onQuit(){}});
 const probe=input as unknown as {log:string[];folds:{start:number;end:number;summary:string;expanded:boolean}[]};const before=JSON.stringify(session.history());
 (probe as unknown as {active:boolean;render():void}).active=true;(probe as unknown as {render():void}).render=()=>{};
 replaySession(session,input,theme,80);assert.equal(probe.folds.length,1);assert.equal(probe.folds[0]!.expanded,false);assert.match(probe.folds[0]!.summary,/✻ (?:Ragionamento|Thinking)/);assert.match(probe.log.join('\n'),/VISIBLE_SUMMARY/);
 assert.match(probe.log.join('\n'),/SECOND_LINE/);assert.match(probe.log.slice(probe.folds[0]!.end).join('\n'),/FINAL_ANSWER/);
 assert.doesNotMatch(probe.log.join('\n'),/PRIVATE_SIGNATURE|PRIVATE_ENCRYPTED/);assert.equal(JSON.stringify(session.history()),before);
 t.after(()=>{(probe as unknown as {active:boolean}).active=false;});
 assert.equal(input.toggleFold(),true);assert.equal(probe.folds[0]!.expanded,true);assert.match(resumeReplay(session,theme,80),/Ragionamento|Thinking/);
});

test('an incoming notice stays outside reasoning folds even while new chunks arrive',()=>{
 const f=fixture(),block=new ReasoningTranscript(f.control,theme,()=>80,true);
 block.append('First thought.');block.flush();f.control.write('INBOX_MESSAGE\n');
 block.append('Second thought.');block.flush();block.finish();
 assert.equal(f.folds.length,2);const notice=f.lines.indexOf('INBOX_MESSAGE');assert.ok(notice>=0);
 assert.ok(f.folds.every(fold=>notice<fold.start||notice>=fold.end));assert.match(f.lines.slice(f.folds[1]!.start).join('\n'),/Second thought/);
});
