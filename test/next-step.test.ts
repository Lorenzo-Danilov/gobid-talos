import {test} from 'node:test';
import assert from 'node:assert/strict';
import {NextStepStream,projectNextSteps,nextStepEventSink} from '../src/core/next-step.js';
import {clientPresentationGuidance} from '../src/core/prompt-suggestion.js';
import {projectNextStepsMarkdown} from '../src/tui/next-step.js';
import {renderAssistantSegment,makeTheme} from '../src/tui/branding.js';
import {plainText} from '../src/tui/terminal-text.js';
import {bootstrap} from '../src/core/bootstrap.js';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import type {AgentEvent} from '../src/core/types.js';
const packet=JSON.stringify({badge:'Confronto',question:'Quale verifica vuoi?',hint:'Scegli una proposta',options:[{label:'Confronta',prompt:'Confronta i due risultati'},{label:'Va bene',prompt:'Va bene così'}]});
for(const tag of ['talos-next'])test('next-step packet '+tag+' streams without leaking JSON and renders Talos controls',()=>{
 let text='';const steps:unknown[]=[];const filter=new NextStepStream(delta=>{text+=delta;},value=>steps.push(value));
 for(const char of `Risposta.\n<${tag}>${packet}</${tag}>\nFine.`)filter.push(char);filter.finish();
 assert.equal(text,'Risposta.\n\nFine.');assert.equal(steps.length,1);
 const markdown=projectNextStepsMarkdown(`Risposta\n<${tag}>${packet}</${tag}>`);
 assert.match(markdown,/Talos/);assert.match(markdown,/talos-next:Confronta/);assert.doesNotMatch(markdown,/"options"/);
 const theme=makeTheme({accentColor:'cyan',mutedColor:'gray',prompt:'> '} as never);
 const rendered=renderAssistantSegment(`Risposta\n<${tag}>${packet}</${tag}>`,theme,100);
 assert.match(plainText(rendered),/Talos/);assert.match(rendered,/\x1b\]8;;talos-next:/);assert.doesNotMatch(plainText(rendered),/"options"/);
});
test('fenced examples remain literal while malformed and incomplete UI packets stay out of chat',()=>{
 const code='```xml\n<talos-next>'+packet+'</talos-next>\n```';assert.equal(projectNextSteps(code).text,code);assert.equal(projectNextSteps(code).steps.length,0);
 for(const text of ['Answer<talos-next>{bad}</talos-next>','Answer<talos-next>'+packet,'Answer<talos-ne'])assert.equal(projectNextSteps(text).text,'Answer');
 const oversized='Answer<talos-next>'+ 'a'.repeat(20000)+'</talos-next>End';assert.equal(projectNextSteps(oversized).text,'AnswerEnd');
});
test('SDK receives normalized next_steps events separately from text, with no synthetic user prompt',()=>{
 const events:AgentEvent[]=[];const filtered=nextStepEventSink(event=>events.push(event),'session');
 filtered.sink({type:'text',delta:'Answer<talos-next>'+packet+'</talos-next>'});filtered.sink({type:'turn_end',stopReason:'end'});filtered.finish();
 assert.deepEqual(events.map(event=>event.type),['text','next_steps','turn_end']);
 const event=events[1];assert.equal(event?.type,'next_steps');if(event?.type==='next_steps')assert.equal(event.steps.options[0]?.prompt,'Confronta i due risultati');
});
test('runtime client guidance automatically selects terminal, SDK and noninteractive output without duplicate UI instructions',async()=>{
 for(const mode of ['tui','sdk','rpc','json','print'] as const){
  const guidance=clientPresentationGuidance(mode);assert.equal((guidance.match(/\[TALOS_CLIENT\]/g)??[]).length,1);assert.match(guidance,new RegExp('Client mode: '+mode));
  if(mode==='sdk')assert.doesNotMatch(guidance,/Tab copies|dimmed composer/);
  if(mode==='print')assert.match(guidance,/no clickable labels/);
 }
 const cwd=mkdtempSync(join(tmpdir(),'talos-client-mode-'));
 try{for(const mode of ['tui','sdk'] as const){
  const harness=await bootstrap({cwd,clientMode:mode,env:{TALOS_NO_GLOBAL_CONFIG:'1',TALOS_NO_SKILLS:'1',TALOS_CONFIG_DIR:join(cwd,'config'),OPENAI_API_KEY:'test',TALOS_PLUGIN_WATCH:'0'}});
  try{assert.match(harness.config.system,new RegExp('Client mode: '+mode));harness.reloadSkills();assert.equal((harness.config.system.match(/\[TALOS_CLIENT\]/g)??[]).length,1);}finally{harness.dispose();}
 }}finally{rmSync(cwd,{recursive:true,force:true});}
});

test('Talos is the product identity for every legacy host profile',async()=>{
 const {buildConfig}=await import('../src/core/config.js');
 for(const profile of ['','chat','danilov']){
  const config=buildConfig({cwd:tmpdir(),env:{TALOS_NO_GLOBAL_CONFIG:'1',TALOS_HOST_PROFILE:profile}});
  assert.match(config.system,/^# Talos/m);assert.doesNotMatch(config.system,/embedded in the [A-Z][a-z]+ workspace/);
 }
});

test('Talos next-step labels fill an editable draft without submitting or replacing existing input',async()=>{
 const {BottomInput}=await import('../src/tui/bottom-input.js');
 let submitted=0;const input=new BottomInput({promptText:()=>'> ',footerLines:()=>[],completion:()=>null,hint:()=>'',onSubmit:async()=>{submitted++;},onQuit(){}});
 const probe=input as unknown as {active:boolean;buffer:string;cursor:number;render():void;linkButtons:unknown[];handleMouse(button:number,x:number,y:number,press:boolean):void};
 probe.active=true;probe.render=()=>{};probe.linkButtons=[{row:1,start:1,end:20,href:'talos-next:'+encodeURIComponent('Confronta (A) e B')}];
 probe.handleMouse(0,4,1,true);assert.equal(probe.buffer,'Confronta (A) e B');assert.equal(submitted,0);
 probe.buffer='Una mia bozza';probe.handleMouse(0,4,1,true);assert.equal(probe.buffer,'Una mia bozza');assert.equal(submitted,0);
});

test('real agent stream separates legacy UI packets from SDK text while retaining resumable model history',async()=>{
 const {runTurn}=await import('../src/core/agent.js');const {buildConfig}=await import('../src/core/config.js');
 const {Session}=await import('../src/core/session.js');const {createToolRegistry}=await import('../src/core/bootstrap.js');
 const cwd=mkdtempSync(join(tmpdir(),'talos-next-stream-')),env={TALOS_NO_GLOBAL_CONFIG:'1',TALOS_COMPACTION:'0',TALOS_CONFIG_DIR:join(cwd,'config')};
 const config=buildConfig({cwd,env}),session=Session.create(config.sessionDir,'next-steps'),events:AgentEvent[]=[];
 const answer='Ciao!\n<talos-next>'+packet+'</talos-next>';
 try{
  await runTurn({config,session,tools:createToolRegistry(env),env,confirm:async()=>true,provider:{id:'test',models:[],complete:async request=>{
   for(const delta of answer.match(/.{1,11}|\n/g)??[])request.onDelta?.(delta);
   return{text:answer,stopReason:'end',toolCalls:[]};}}},'Rispondi ciao',event=>events.push(event),new AbortController().signal);
  const text=events.filter(event=>event.type==='text').map(event=>event.delta).join('');assert.equal(text,'Ciao!\n');
  assert.equal(events.filter(event=>event.type==='next_steps').length,1);assert.match(JSON.stringify(session.history()),/talos-next/);
 }finally{rmSync(cwd,{recursive:true,force:true});}
});
