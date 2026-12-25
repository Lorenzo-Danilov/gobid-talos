import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ProgramPreparation} from '../src/tui/program-preparation.js';
import {GenerationProgressTracker} from '../src/tui/generation-progress.js';
import {preparationCard} from '../src/tui/preparation-card.js';
import {plainText,terminalWidth} from '../src/tui/terminal-text.js';

test('program writes are discovered before content strings and the JSON program have finished',()=>{
 const tracker=new GenerationProgressTracker();
 tracker.observe({type:'tool_delta',id:'program',name:'execute',index:0,delta:'{"mode":"program","code":"await tools.write_file({path: \\"src/one.ts\\", content: \\"'});
 const early=tracker.observe({type:'tool_delta',id:'program',name:'execute',index:0,delta:'PRIVATE_CONTENT'.repeat(1000)});
 assert.ok(early);assert.deepEqual(early.files?.map(file=>file.path),['src/one.ts']);assert.match(early.activity!,/1 file/);
 const rest=JSON.stringify('"}); await tools.edit_file({path: "src/two.ts",old_string: "x",new_string: "y"});').slice(1,-1);
 const next=tracker.observe({type:'tool_delta',id:'program',name:'execute',index:0,delta:rest});
 assert.ok(next);assert.deepEqual(next.files?.map(file=>[file.path,file.operation]),[['src/one.ts','write'],['src/two.ts','edit']]);
 const card=preparationCard(next,80);assert.ok(card.some(row=>/◇.*one\.ts/.test(plainText(row))));assert.ok(card.some(row=>/◇.*two\.ts/.test(plainText(row))));assert.match(plainText(card.at(-1)!),/old_string: "x",new_string:$/);assert.ok(card.length<=9);
});
test('split JSON escapes, quoted path keys and bracket calls are recognized without evaluating source',()=>{
 const program=new ProgramPreparation();
 const code='await tools["write_file"]({"path":"src/caf\\u00e9.ts",content:"x"}); await tools.$result("edit_file", {path:\'src/second.ts\',new_string:\'y\'});';
 const packet=JSON.stringify({code});for(const char of packet)program.push(char);
 assert.deepEqual(program.files.map(file=>file.path),['src/café.ts','src/second.ts']);
});
test('comments, strings, dynamic templates, read calls and data code are not claimed as writes',()=>{
 const program=new ProgramPreparation();
 program.push(JSON.stringify({code:'// tools.write_file({path:"comment.ts"})\n const example = "tools.write_file({path:\\"quoted.ts\\"})"; /* tools.edit_file({path:"block.ts"}) */ await tools.read_file({path:"read.ts"}); await tools.write_file({path:`src/${name}.ts`,content:"x"});',data:{code:'tools.write_file({path:"data.ts"})'}}));
 assert.deepEqual(program.files,[]);
});
test('file targets are deduplicated and bounded and previews vanish when execution begins',()=>{
 const program=new ProgramPreparation(true);program.push(JSON.stringify({args:{code:Array.from({length:100},(_,i)=>`await tools.write_file({path:"src/${i}.ts",content:"x"});`).join('\n')}}));assert.equal(program.files.length,64);
 const tracker=new GenerationProgressTracker();tracker.observe({type:'tool_delta',id:'w',name:'write_file',index:0,delta:'{"path":"src/a.ts","content":"x'});
 const preparing=tracker.observe({type:'tool_delta',id:'w',name:'write_file',index:0,delta:'more'});assert.ok(preparing);assert.match(preparationCard(preparing,25).join('\n'),/a.ts/);
 for(const line of preparationCard({...preparing,files:program.files},25))assert.ok(terminalWidth(plainText(line))<=24);
 const executing=tracker.observe({type:'tool_call',call:{type:'tool_call',id:'w',name:'write_file',input:{path:'src/a.ts',content:'x'}}});assert.ok(executing);assert.deepEqual(preparationCard(executing,80),[]);
});

test('program data paths appear while large file content is still streaming',()=>{
 const tracker=new GenerationProgressTracker();const code='const payload = tools.$data; await tools.write_file(payload);';
 tracker.observe({type:'tool_delta',id:'d',name:'execute',index:0,delta:'{"mode":"program","code":'+JSON.stringify(code)+',"data":{"path":"src/large.ts","content":"'});
 const progress=tracker.observe({type:'tool_delta',id:'d',name:'execute',index:0,delta:'PRIVATE_PAYLOAD'.repeat(10000)});
 assert.ok(progress);assert.deepEqual(progress.files?.map(file=>file.path),['src/large.ts']);assert.doesNotMatch(preparationCard(progress,80).join('\n'),/PRIVATE_PAYLOAD/);
});
test('explicit data array loops discover each file without counting unrelated input paths',()=>{
 const program=new ProgramPreparation();const code='for (const file of tools.$data.files) { await tools.write_file(file); }';
 const input=JSON.stringify({code,data:{files:[{path:'src/a.ts',content:'a'},{path:'src/b.ts',content:'b'}],unrelated:{path:'DO_NOT_CLAIM'}}});
 for(let offset=0;offset<input.length;offset+=7)program.push(input.slice(offset,offset+7));
 assert.deepEqual(program.files.map(file=>file.path),['src/a.ts','src/b.ts']);
});

test('preparation preview occupies the chat body and disappears without becoming transcript history',async t=>{
 const {BottomInput}=await import('../src/tui/bottom-input.js');const {Terminal}=await import('@xterm/headless');const {stdout}=await import('node:process');
 const terminal=new Terminal({cols:100,rows:30,allowProposedApi:true});t.after(()=>terminal.dispose());
 const input=new BottomInput({nativeScroll:false,promptText:()=>'>',footerLines:()=>['MODEL FOOTER'],completion:()=>null,hint:()=>'',onSubmit:async()=>{},onQuit(){}});
 const probe=input as unknown as {active:boolean;running:boolean;alternateScreen:boolean;statusLabel:string;log:string[];cols():number;rows():number;render(force?:boolean):void};
 probe.running=true;probe.alternateScreen=true;probe.statusLabel='Preparing program';probe.cols=()=>100;probe.rows=()=>30;
 const frame=(update:()=>void)=>{let output='';const original=stdout.write;probe.active=true;
  stdout.write=((chunk:unknown)=>{output+=String(chunk);return true;}) as typeof stdout.write;
  try{update();probe.render(true);}finally{stdout.write=original;probe.active=false;}return output;};
 const progress={tokens:13000,estimated:true,active:true,files:[{path:'src/one.ts',operation:'write' as const},{path:'src/two.ts',operation:'edit' as const}]};
 const first=frame(()=>{input.write('COMPLETED_TOOLS\n');input.setGenerationProgress(progress);});
 await new Promise<void>(resolve=>terminal.write(first,resolve));
 const visible=()=>Array.from({length:30},(_,index)=>terminal.buffer.active.getLine(index)?.translateToString(true)??'').join('\n');
 assert.match(visible(),/one.ts/);assert.match(visible(),/two.ts/);assert.ok(visible().indexOf('COMPLETED_TOOLS')<visible().indexOf('one.ts'));assert.ok(visible().indexOf('one.ts')<visible().indexOf('MODEL FOOTER'));
 assert.doesNotMatch(probe.log.join('\n'),/one.ts|two.ts/);
 const second=frame(()=>input.setGenerationProgress(null));await new Promise<void>(resolve=>terminal.write(second,resolve));assert.doesNotMatch(visible(),/one.ts|two.ts/);assert.match(visible(),/COMPLETED_TOOLS/);
});
