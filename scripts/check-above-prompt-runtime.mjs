import assert from 'node:assert/strict';
import {ModAbovePromptHost} from '../dist/tui/mod-above-prompt-host.js';
import {makeTheme} from '../dist/tui/branding.js';
import {DEFAULT_UI} from '../dist/core/config.js';
import {GOBIDGROUP_DARK} from '../dist/tui/theme.js';
import {plainText,terminalWidth} from '../dist/tui/terminal-text.js';
const controller=new AbortController();let calls=0;
const band=new ModAbovePromptHost(()=>makeTheme(DEFAULT_UI,GOBIDGROUP_DARK),()=>{});
band.set({id:'node:above',title:'',signal:controller.signal,
 render:async(_width,_height,state)=>({type:'Button',props:{key:'go',label:state?.view?.agentId??'main',onPress:()=>calls++}}),
 invoke:async(_event,_key,_value,callback)=>callback?.(),subscribe:()=>()=>{},close:()=>controller.abort()});
band.frame(40,4,true,false,{agentId:'worker'});await new Promise(resolve=>setImmediate(resolve));
const lines=band.frame(40,4,true,false,{agentId:'worker'});
assert.match(plainText(lines.join('\n')),/worker/);assert.ok(lines.every(line=>terminalWidth(line)<40));
band.key('',{name:'return'});await new Promise(resolve=>setImmediate(resolve));assert.equal(calls,1);
band.dispose();assert.deepEqual(band.frame(40,4,false,false),[]);
console.log('Native AbovePrompt rendering, controls and cleanup OK');
