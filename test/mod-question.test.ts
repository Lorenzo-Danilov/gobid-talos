import {test} from 'node:test';
import assert from 'node:assert/strict';
import {jsx,type ModUiElement} from '../src/plugins/mod-ui-tree.js';
import {bindQuestionControls,showModQuestion} from '../src/tui/mod-question.js';
import type {TuiTheme} from '../src/tui/branding.js';
import type {TerminalScreen} from '../src/tui/terminal-screen.js';
const theme=new Proxy({},{get:()=> (text:string)=>text}) as TuiTheme;
const tick=()=>new Promise(resolve=>setTimeout(resolve,20));
test('question controls preserve native choices and host-owned cancellation and text submission',()=>{
 const answers:(string|null)[]=[],draft={text:''};
 const answer=(value:string|null)=>answers.push(value);
 assert.throws(()=>bindQuestionControls(jsx('Button',{value:'Injected'}),['Yes','No'],answer,draft),/opzioni native/);
 assert.throws(()=>bindQuestionControls(jsx('Button',{value:'Yes',onPress(){}}),['Yes'],answer,draft),/riservata/);
 const button=bindQuestionControls(jsx('Button',{value:'Yes',label:'Continue'}),['Yes'],answer,draft) as ModUiElement;
 (button.props.onPress as ()=>void)();assert.deepEqual(answers,['Yes']);
 const input=bindQuestionControls(jsx('Input',{}),['Yes'],answer,draft) as ModUiElement;
 (input.props.onInput as (text:string)=>void)('Custom answer');
 const submit=bindQuestionControls(jsx('Button',{action:'submit'}),['Yes'],answer,draft) as ModUiElement;
 (submit.props.onPress as ()=>void)();assert.equal(answers.at(-1),'Custom answer');
 const cancel=bindQuestionControls(jsx('Button',{action:'cancel'}),['Yes'],answer,draft) as ModUiElement;
 (cancel.props.onPress as ()=>void)();assert.equal(answers.at(-1),null);
});
test('interactive question accepts an actual keyboard gesture and closes its screen',async()=>{
 const signal=new AbortController().signal;let screen:TerminalScreen|undefined,dismissed=0;
 const tree=jsx('Button',{key:'yes',label:'Continue',value:'Yes'});
 const answer=showModQuestion({title:'Continue?',tree,choices:['Yes','No'],signal,theme,
  show:value=>{screen=value;value.render(70,20);},dismiss:()=>{dismissed++;},refresh(){},subscribe:()=>()=>{},render:async()=>({title:'Continue?',tree})});
 await tick();screen!.render(70,20);screen!.key('\r',{name:'return'});
 assert.deepEqual(await answer,{answer:'Yes'});assert.equal(dismissed,1);
});
test('aborted and unloaded question presentations cannot leave a stale dialog waiting',async()=>{
 for(const unload of [false,true]){
  const controller=new AbortController();let screen:TerminalScreen|undefined,changed=()=>{},removed=0;
  const tree=jsx('Button',{value:'Yes',label:'Continue'});let current:typeof tree|undefined=tree;
  const answer=showModQuestion({title:'Q',tree,choices:['Yes'],signal:controller.signal,theme,
   show:value=>{screen=value;value.render(60,20);},dismiss(){},refresh(){},subscribe:listener=>{changed=listener;return()=>{removed++;};},render:async()=>({title:'Q',tree:current})});
  await tick();screen!.render(60,20);
  if(unload){current=undefined;changed();screen!.render(60,20);}else controller.abort();
  assert.deepEqual(await answer,unload?{fallback:true}:{answer:null});assert.equal(removed,1);
 }
});

test('select navigation updates selection but only confirmation answers the native question',()=>{
 const answers:(string|null)[]=[],draft:{text:string;selection?:string}={text:''};
 const tree=jsx('Select',{options:[{label:'Continue',value:'Yes'},{label:'Stop',value:'No'}]});
 const bound=bindQuestionControls(tree,['Yes','No'],value=>answers.push(value),draft) as ModUiElement;
 (bound.props.onSelect as (value:string)=>void)('No');assert.deepEqual(answers,[]);
 (bound.props.onSubmit as ()=>void)();assert.deepEqual(answers,['No']);
});

test('queued custom questions wait for the active dialog even when an intermediate waiter is cancelled',async()=>{
 const owner={},screens:TerminalScreen[]=[],tree=jsx('Button',{value:'Yes',label:'Continue'});
 const launch=(controller:AbortController)=>showModQuestion({owner,title:'Q',tree,choices:['Yes'],signal:controller.signal,theme,
  show:screen=>{screens.push(screen);screen.render(60,20);},dismiss(){},refresh(){},subscribe:()=>()=>{},render:async()=>({title:'Q',tree})});
 const first=launch(new AbortController());await tick();const cancelled=new AbortController(),second=launch(cancelled);const rejected=assert.rejects(second);cancelled.abort();await rejected;
 const third=launch(new AbortController());await tick();assert.equal(screens.length,1);
 screens[0]!.render(60,20);screens[0]!.key('\r',{name:'return'});assert.deepEqual(await first,{answer:'Yes'});
 await tick();assert.equal(screens.length,2);screens[1]!.render(60,20);screens[1]!.key('\r',{name:'return'});assert.deepEqual(await third,{answer:'Yes'});
});
