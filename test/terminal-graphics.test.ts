import {randomBytes} from "node:crypto";
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {inflateSync} from 'node:zlib';
import {imageProtocol,TerminalGraphics,type TerminalImage} from '../src/tui/terminal-graphics.js';
import {decodeModPng} from '../src/tui/mod-png.js';
import {jsx} from '../src/plugins/mod-ui-tree.js';
import {ModPaneScreen} from '../src/tui/mod-pane-screen.js';
import {makeTheme} from '../src/tui/branding.js';
import {DEFAULT_UI} from '../src/core/config.js';
import {GOBIDGROUP_DARK} from '../src/tui/theme.js';
const image:TerminalImage={x:2,y:3,columns:4,rows:2,imageColumns:4,imageRows:2,source:{width:2,height:2,rgba:Buffer.from([255,0,0,255,0,255,0,255,0,0,255,255,255,255,255,255]).toString('base64')}};
function commands(value:string){return [...value.matchAll(/\x1b_G([^;]*);([^\x1b]*)\x1b\\/g)].map(match=>({header:match[1]!,payload:match[2]!}));}
test('native image protocols are selected only for a known interactive terminal',()=>{
 assert.equal(imageProtocol({KITTY_WINDOW_ID:'1'},true),'kitty');
 assert.equal(imageProtocol({TERM_PROGRAM:'ghostty'},true),'kitty');
 assert.equal(imageProtocol({TERM_PROGRAM:'iTerm.app'},true),'iterm2');
 assert.equal(imageProtocol({KITTY_WINDOW_ID:'1'},false),'cells');
 assert.equal(imageProtocol({TERM:'dumb',TALOS_IMAGE_PROTOCOL:'kitty'},true),'cells');
 assert.equal(imageProtocol({TMUX:'server',KITTY_WINDOW_ID:'1'},true),'cells');
 assert.equal(imageProtocol({TALOS_IMAGE_PROTOCOL:'cells',KITTY_WINDOW_ID:'1'},true),'cells');
 assert.equal(imageProtocol({TERM_PROGRAM:'unknown'},true),'cells');
});
test('Kitty sends bounded quiet payloads with source clipping and deletes only owned images',()=>{
 const terminal=new TerminalGraphics('kitty');
 const output=terminal.draw([image],80,24),parts=commands(output);
 assert.equal(parts.length,1);assert.match(parts[0]!.header,/a=T,t=d,f=32/);assert.match(parts[0]!.header,/q=2,C=1,c=4,r=2/);
 assert.deepEqual(inflateSync(Buffer.from(parts.map(part=>part.payload).join(''),'base64')),Buffer.from(String(image.source.rgba),'base64'));
 assert.ok(output.startsWith('\x1b7\x1b[4;3H'));assert.ok(output.endsWith('\x1b8'));
 const id=/i=(\d+)/.exec(parts[0]!.header)![1];
 assert.equal(terminal.clear().commands,`\x1b_Ga=d,d=I,i=${id},q=2\x1b\\`);assert.equal(terminal.clear().commands,'');
 const clipped=commands(terminal.draw([{...image,y:-1,clipTop:0}],80,24))[0]!;
 assert.match(clipped.header,/r=1,x=0,y=1,w=2,h=1/);
 const large={...image,source:{width:128,height:128,rgba:randomBytes(128*128*4).toString('base64')}};
 const split=commands(terminal.draw([large],80,24));assert.ok(split.length>1);
 for(const part of split)assert.ok(part.payload.length<=4096);assert.match(split[0]!.header,/m=1$/);assert.equal(split.at(-1)!.header,'m=0');
});
test('iTerm2 always uses inline multipart images and crops without scrolling the final row',()=>{
 const terminal=new TerminalGraphics('iterm2');
 const output=terminal.draw([{...image,y:22}],80,24);
 assert.match(output,/MultipartFile=inline=1;/);assert.match(output,/height=1;/);assert.ok(!output.includes('inline=0'));
 const parts=[...output.matchAll(/\x1b\]1337;FilePart=([^\x07]*)\x07/g)];
 const decoded=decodeModPng(Buffer.from(parts.map(part=>part[1]).join(''),'base64'));
 assert.equal(decoded.width,2);assert.equal(decoded.height,1);assert.deepEqual([...decoded.rgba],[255,0,0,255,0,255,0,255]);
 const cleanup=terminal.clear();assert.ok(cleanup.repaint);assert.match(cleanup.commands,/\[23;1H\x1b\[2K/);
});
test('malformed sources cannot inject terminal commands and text fallback has no protocol output',()=>{
 for(const protocol of ['kitty','iterm2','cells'] as const){
  const terminal=new TerminalGraphics(protocol);
  assert.equal(terminal.draw([{...image,source:{rgba:'\x1b]52;secret\x07',width:1,height:1}}],80,24),'');
  assert.equal(terminal.draw([{...image,x:Number.NaN}],80,24),'');
  if(protocol==='cells')assert.equal(terminal.draw([image],80,24),'');
 }
});
test('Pane exposes clipped image geometry separately from text and interactive controls',async()=>{
 const life=new AbortController(),theme=makeTheme(DEFAULT_UI,GOBIDGROUP_DARK);
 const screen=new ModPaneScreen({id:'picture',title:'Picture',signal:life.signal,
  render:async()=>jsx('Image',{key:'image',source:image.source,columns:4,rows:2,alt:'pixels'}),
  invoke:async()=>{},subscribe:()=>()=>{},close:()=>life.abort()},()=>theme,()=>{});
 screen.render(30,12);await new Promise(resolve=>setImmediate(resolve));
 const lines=screen.render(30,12),frames=screen.graphics();
 assert.equal(frames.length,1);assert.equal(frames[0]!.x,1);assert.equal(frames[0]!.y,3);
 assert.equal(frames[0]!.clipTop,3);assert.equal(frames[0]!.clipBottom,9);
 assert.ok(lines.every(line=>!line.includes('\x1b_G')&&!line.includes('1337;')));
 screen.dispose();
});
