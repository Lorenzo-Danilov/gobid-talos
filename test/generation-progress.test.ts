import {test} from 'node:test';
import {THINKING_PHRASES} from '../src/tui/thinking-phrases.js';
import assert from 'node:assert/strict';
import {GenerationProgressTracker,generationTokenLabel} from '../src/tui/generation-progress.js';
import {BottomInput} from '../src/tui/bottom-input.js';
import {AgentSessions} from '../src/tui/agent-sessions.js';
import {plainText,terminalWidth} from '../src/tui/terminal-text.js';

test('tool streaming shows file preparation and increasing estimated tokens before a completed call',()=>{
 const tracker=new GenerationProgressTracker();tracker.observe({type:'turn_start',turn:1});
 tracker.observe({type:'tool_delta',id:'w',index:0,name:'write_file',delta:'{"pa'});
 const first=tracker.observe({type:'tool_delta',id:'w',index:0,name:'write_file',delta:'th":"src/report.ts","content":"'});
 assert.ok(first);assert.match(first.activity!,/src\/report.ts/);assert.equal(first.estimated,true);
 const next=tracker.observe({type:'tool_delta',id:'w',index:0,name:'write_file',delta:'SECRET_CONTENT'.repeat(10000)});
 assert.ok(next);assert.ok(next.tokens>first.tokens);assert.doesNotMatch(next.activity!,/SECRET_CONTENT/);assert.match(generationTokenLabel(next),/^~/);
 const complete=tracker.observe({type:'turn_end',stopReason:'tool_use',usage:{inputTokens:10,outputTokens:5500}});
 assert.ok(complete);assert.equal(complete.tokens,5500);assert.equal(complete.estimated,false);assert.equal(complete.active,false);
 tracker.observe({type:'turn_start',turn:2});const text=tracker.observe({type:'text',delta:'More output'});assert.ok(text&&text.tokens>5500);
 assert.equal(tracker.observe({type:'done'}),null);
});
test('reasoning is counted without exposing its content and missing usage remains explicitly estimated',()=>{
 const tracker=new GenerationProgressTracker();const thinking=tracker.observe({type:'reasoning',delta:'PRIVATE_REASONING'.repeat(10)});
 assert.ok(thinking);assert.ok(thinking.tokens>0);assert.doesNotMatch(thinking.activity!,/PRIVATE/);
 const end=tracker.observe({type:'turn_end',stopReason:'end'});assert.ok(end?.estimated);assert.equal(end.tokens,thinking.tokens);
 assert.equal(tracker.observe({type:'error',message:'cancelled'}),null);
});
test('wrapper calls identify their file operation and retain bounded probes for huge deltas',()=>{
 const tracker=new GenerationProgressTracker();
 const progress=tracker.observe({type:'tool_delta',id:'execute',index:0,name:'execute',delta:'{"tool":"write_file","args":{"path":"src/output.ts","content":"'+'x'.repeat(1000000)});
 assert.ok(progress);assert.match(progress.activity!,/src\/output.ts/);
 const internals=tracker as unknown as {tools:Map<number,{probe:string}>};assert.ok(internals.tools.get(0)!.probe.length<=4096);
 for(let index=1;index<100;index++)tracker.observe({type:'tool_delta',id:String(index),index,name:'read_file',delta:''});assert.equal(internals.tools.size,32);
});
test('status row shows generation progress and exact provider tokens without adding transcript rows',()=>{
 const input=new BottomInput({promptText:()=>'>',footerLines:()=>[],completion:()=>null,hint:()=>'',onSubmit:async()=>{},onQuit(){}});
 const probe=input as unknown as {statusLine():string;statusLabel:string|null;displayCols():number;log:string[]};probe.displayCols=()=>100;probe.statusLabel='Working';
 input.setGenerationProgress({tokens:1234,estimated:true,active:true,activity:'Preparing file · src/report.ts'});
 const line=plainText(probe.statusLine());assert.match(line,/Preparing file/);assert.match(line,/~1.?234 token output/);assert.ok(terminalWidth(line)<=99);assert.equal(probe.log.length,0);
 input.setGenerationProgress({tokens:1200,estimated:false,active:false});assert.doesNotMatch(plainText(probe.statusLine()),/~/);
 input.setGenerationProgress(null);assert.doesNotMatch(plainText(probe.statusLine()),/token output/);
});
test('worker stream arguments advance its status without polluting its transcript or final accounting',()=>{
 const sessions=new AgentSessions();sessions.record({type:'kingdom',phase:'session',kingdomId:'team',sessionId:'worker',slug:'worker',state:'spawned',at:1,goal:'Work'});
 sessions.record({type:'turn_start',turn:1},2,'worker');sessions.record({type:'tool_delta',id:'w',index:0,name:'write_file',delta:'{"path":"a.ts","content":"PRIVATE_PAYLOAD"}'},3,'worker');
 const current=sessions.get('worker')!;assert.ok(current.generation?.tokens);assert.match(current.activity,/a.ts/);assert.doesNotMatch(current.transcript.join('\n'),/PRIVATE_PAYLOAD/);assert.equal(current.outputTokens,0);
 sessions.record({type:'turn_end',stopReason:'tool_use',usage:{inputTokens:4,outputTokens:20}},4,'worker');assert.equal(sessions.get('worker')!.outputTokens,20);assert.equal(sessions.get('worker')!.generation?.estimated,false);
});

test('Anthropic argument chunks update the status before the stream finishes',async()=>{
 const {parseAnthropicStream}=await import('../src/providers/anthropic.js');
 let controller!:ReadableStreamDefaultController<Uint8Array>,received!:()=>void,finished=false;
 const streaming=new ReadableStream<Uint8Array>({start(value){controller=value;}}),encoder=new TextEncoder();
 const send=(data:Record<string,unknown>)=>controller.enqueue(encoder.encode('data: '+JSON.stringify(data)+'\n\n'));
 const tracker=new GenerationProgressTracker();let progress:ReturnType<GenerationProgressTracker['observe']>;
 const early=new Promise<void>(resolve=>received=resolve);
 const response=parseAnthropicStream(streaming,undefined,undefined,undefined,event=>{progress=tracker.observe({type:'tool_delta',...event});if(progress?.tokens)received();}).then(result=>{finished=true;return result;});
 send({type:'content_block_start',index:0,content_block:{type:'tool_use',id:'write',name:'write_file',input:{}}});
 send({type:'content_block_delta',index:0,delta:{type:'input_json_delta',partial_json:'{"path":"src/in-progress.ts","content":"const value = '}});
 await early;assert.equal(finished,false);assert.match(progress!.activity!,/in-progress.ts/);assert.ok(progress!.estimated);
 send({type:'content_block_delta',index:0,delta:{type:'input_json_delta',partial_json:'42;"}'}});
 send({type:'content_block_stop',index:0});send({type:'message_delta',delta:{stop_reason:'tool_use'}});send({type:'message_stop'});controller.close();
 const complete=await response;assert.equal(complete.toolCalls[0]?.input.path,'src/in-progress.ts');
});

test('command, search, read and program preparation have readable labels without raw arguments',async()=>{
 const {generationActivity}=await import('../src/tui/generation-activity.js');
 for(const [tool,label]of [['bash',/comando|command/],['process_run',/comando|command/],['grep',/ricerca|search/],['read_file',/lettura|read/],['run_program',/programma|program/],['ask_user',/domanda|question/],['browser_open',/navigazione|browsing/],['memory_save',/memoria|memory/],['agent',/delega|delegation/]] as const)
  assert.match(generationActivity(tool),label);
 for(const [wrapper,prefix]of [['execute','{"tool":"ba'],['tool_invoke','{"name":"ba']] as const){
  const tracker=new GenerationProgressTracker();tracker.observe({type:'tool_delta',id:'x',index:0,name:wrapper,delta:prefix});
  const progress=tracker.observe({type:'tool_delta',id:'x',index:0,name:wrapper,delta:'sh","args":{"command":"PRIVATE_COMMAND'});
  assert.ok(progress);assert.match(progress.activity!,/comando|command/);assert.doesNotMatch(progress.activity!,/PRIVATE_COMMAND|args|bash/);
 }
 const program=new GenerationProgressTracker().observe({type:'tool_delta',id:'p',index:0,name:'execute',delta:'{"mode":"program","code":"PRIVATE_CODE'});
 assert.ok(program);assert.match(program.activity!,/programma|program/);assert.doesNotMatch(program.activity!,/PRIVATE_CODE/);
});

test('a nested argument named name does not replace the tool being prepared',()=>{
 const tracker=new GenerationProgressTracker();
 tracker.observe({type:'tool_delta',id:'m',index:0,name:'tool_invoke',delta:'{"name":"memory_save","args":{'});
 const progress=tracker.observe({type:'tool_delta',id:'m',index:0,name:'tool_invoke',delta:'"name":"private-slug","body":"'+ 'x'.repeat(10000)});
 assert.ok(progress);assert.match(progress.activity!,/memoria|memory/);assert.doesNotMatch(progress.activity!,/private-slug/);
});

test('compact status keeps tokens readable without leaking truncated ANSI or hyperlink controls',()=>{
 const input=new BottomInput({promptText:()=>'>',footerLines:()=>[],completion:()=>null,hint:()=>'',onSubmit:async()=>{},onQuit(){}});
 const probe=input as unknown as {statusLine():string;displayCols():number;frame:number;startedAt:number};
 probe.startedAt=Date.now()-273000;
 input.setStatus('Working');input.setGenerationProgress({tokens:19487,estimated:true,active:true,activity:'Preparing file · tmp/perito-css-mercato-con-nome-lungo.ts'});
 for(const width of [120,100,90,72,60,48,32,24])for(const frame of [0,5,27]) {
  probe.displayCols=()=>width;probe.frame=frame;
  const row=plainText(probe.statusLine());assert.ok(terminalWidth(row)<=width-1,`${width}: ${row}`);
  assert.doesNotMatch(row,/\[0m|\]8;;|\x1b|undefined/);
  if(width<100){assert.match(row,/~19\.5k/);assert.doesNotMatch(row,/19,487|token output/);}
  if(width>=100)assert.match(row,/esc (?:per interrompere|to interrupt)/);
 }
 input.setGenerationProgress(null);input.setStatus('Attesa token');

 for(const width of [90,48,32,24]){probe.displayCols=()=>width;const row=plainText(probe.statusLine());assert.doesNotMatch(row,/Attesa token/);
  if(width>=48)assert.ok(THINKING_PHRASES.some(phrase=>row.includes(phrase.slice(0,Math.min(phrase.length,8)))),row);}
});

test('styled model-refresh labels are normalized before storing or animating status on compact windows',()=>{
 const input=new BottomInput({promptText:()=>'>',footerLines:()=>[],completion:()=>null,hint:()=>'',onSubmit:async()=>{},onQuit(){}});
 const probe=input as unknown as {statusLine():string;statusLabel:string|null;displayCols():number;frame:number};
 const label='Refreshing provider models…';
 input.setStatus(`\x1b[38;2;137;150;165m${label}\x1b[0m`);
 try {
  assert.equal(probe.statusLabel,label);
  for(const width of [24,32,48,60,90,120])for(const frame of [0,3,17]){
   probe.displayCols=()=>width;probe.frame=frame;
   const row=plainText(probe.statusLine());
   assert.ok(terminalWidth(row)<=width-1,row);
   assert.doesNotMatch(row,/\[38;|\[0m|137;150;165|\]8;;|\x1b/);
   assert.match(row,/Refreshing/);
  }
  input.setStatus('\x1b]8;;https://example.test\x1b\\Catalog\x1b]8;;\x1b\\\n  refresh');
  assert.equal(probe.statusLabel,'Catalog refresh');
 } finally {input.setStatus(null);}
});
