import {test} from 'node:test';
import assert from 'node:assert/strict';
import {jsx,resolveModUiElements} from '../src/plugins/mod-ui-tree.js';
import {renderModPaneBody} from '../src/tui/mod-pane-render.js';
import {makeTheme} from '../src/tui/branding.js';
import {DEFAULT_UI} from '../src/core/config.js';
import {GOBIDGROUP_DARK} from '../src/tui/theme.js';
import {plainText,terminalWidth} from '../src/tui/terminal-text.js';
const theme=makeTheme(DEFAULT_UI,GOBIDGROUP_DARK);
const button=(key:string,props:Record<string,unknown>={})=>jsx('Button',{key,label:key,...props});

test('row growth, shrinking and bounds keep controls on their painted cells',()=>{
 const growing=renderModPaneBody(jsx('Box',{flexDirection:'row',children:[button('A',{width:5,flexGrow:1}),button('B',{width:5,flexGrow:2}),button('C',{width:5})]}),30,theme);
 assert.deepEqual(growing.controls.map(c=>[c.x,c.width]),[[0,10],[10,15],[25,5]]);
 const bounded=renderModPaneBody(jsx('Box',{flexDirection:'row',children:[button('A',{width:5,flexGrow:1,maxWidth:8}),button('B',{width:5,flexGrow:2}),button('C',{width:5})]}),30,theme);
 assert.deepEqual(bounded.controls.map(c=>c.width),[8,17,5]);
 const shrinking=renderModPaneBody(jsx('Box',{flexDirection:'row',children:[button('A',{width:10,flexShrink:0}),button('B',{width:10})]}),12,theme);
 assert.deepEqual(shrinking.controls.map(c=>[c.x,c.width]),[[0,10],[10,2]]);
 for(const c of growing.controls)assert.match(plainText(growing.lines[c.y]!).slice(c.x),new RegExp('^\\[ '+c.key+' \\]'));
});
test('row wrap, reverse and vertical growth keep content and hitboxes ordered',()=>{
 for(const flexWrap of ['wrap','wrap-reverse']){
  const body=renderModPaneBody(jsx('Box',{flexDirection:'row',flexWrap,gap:1,children:[button('A',{width:8}),button('B',{width:8}),button('C',{width:8})]}),17,theme);
  assert.equal(body.lines.length,3);const a=body.controls.find(c=>c.key==='A')!,c=body.controls.find(c=>c.key==='C')!;
  assert.equal(a.y,flexWrap==='wrap'?0:2);assert.equal(c.y,flexWrap==='wrap'?2:0);
  for(const control of body.controls)assert.match(plainText(body.lines[control.y]!).slice(control.x),new RegExp('^\\[ '+control.key+' \\]'));
 }
 const reversed=renderModPaneBody(jsx('Box',{flexDirection:'column-reverse',children:[jsx('Text',{children:'A1\nA2'}),jsx('Text',{children:'B'})]}),10,theme);
 assert.deepEqual(reversed.lines.map(plainText).map(s=>s.trim()),['B','A1','A2']);
 const growing=renderModPaneBody(jsx('Box',{height:6,children:[jsx('Box',{flexGrow:1,children:button('A')}),button('B')]}),10,theme);
 assert.equal(growing.controls.find(c=>c.key==='B')!.y,5);
});
test('absolute boxes overlay without moving siblings and covered controls cannot receive clicks',()=>{
 const body=renderModPaneBody(jsx('Box',{height:4,children:[button('Under',{width:12}),jsx('Text',{children:'Second row'}),jsx('Box',{position:'absolute',left:0,top:0,width:8,height:1,children:button('Top')})]}),20,theme);
 assert.match(plainText(body.lines[0]!),/^\[ Top \]/);assert.match(plainText(body.lines[1]!),/^Second row/);
 assert.deepEqual(body.controls.map(c=>c.key),['Top']);assert.equal(body.controls[0]!.x,0);assert.equal(body.controls[0]!.y,0);
 const edge=renderModPaneBody(jsx('Box',{height:2,children:jsx('Box',{position:'absolute',left:-2,top:0,width:6,children:jsx('Text',{color:'red',children:'abcdef'})})}),5,theme);
 assert.match(plainText(edge.lines[0]!),/^cdef/);assert.ok(edge.lines.every(line=>terminalWidth(line)<=5));assert.match(edge.lines[0]!,/\x1b\[/);
});
test('Raster validates every cell before exposing only printable characters and generated colors',()=>{
 const words=Buffer.alloc(24);words.writeUInt32LE(65,0);words.writeUInt32LE(0xff0000,4);words.writeUInt32LE(0x1000000,8);words.writeUInt32LE(66,12);words.writeUInt32LE(0x00ff00,16);words.writeUInt32LE(0x0000ff,20);
 const raster=(cells=words.toString('base64'))=>jsx('Raster',{key:'pixels',columns:2,rows:1,cells});
 const body=renderModPaneBody(raster(),1,theme);assert.equal(plainText(body.lines[0]!),'A');assert.match(body.lines[0]!,/38;2;255;0;0/);
 words.writeUInt32LE(27,12);assert.throws(()=>renderModPaneBody(raster(),1,theme),/cella 1/);
 assert.throws(()=>renderModPaneBody(raster('bad'),10,theme),/base64/);
});
test('RGBA images render in portable terminal cells; unsupported sources use alt without filesystem access',()=>{
 const {Image}=resolveModUiElements({surface:'terminal',component:'Pane'});
 const source={rgba:Buffer.from([255,0,0,255,0,255,0,255]).toString('base64'),width:2,height:1};
 const body=renderModPaneBody(Image!({source,columns:2,rows:1,alt:'two pixels'}),2,theme);
 assert.match(body.lines[0]!,/48;2;255;0;0/);assert.match(body.lines[0]!,/48;2;0;255;0/);assert.equal(terminalWidth(body.lines[0]!),2);
 const fallback=renderModPaneBody(Image!({source:{file:'/proc/self/environ',format:'png'},columns:20,rows:2,alt:'Image unavailable'}),20,theme);
 assert.match(plainText(fallback.lines.join('\n')),/Image unavailable/);
 assert.throws(()=>renderModPaneBody(Image!({source:{...source,rgba:''},columns:2,rows:1,alt:'bad'}),2,theme),/RGBA/);
});

test('vertical wrapping retains multiline children and maps reverse columns to their controls',()=>{
 for(const flexWrap of ['wrap','wrap-reverse']){
  const body=renderModPaneBody(jsx('Box',{height:3,flexWrap,rowGap:0,columnGap:2,children:[button('A'),jsx('Text',{children:'one\ntwo'}),button('B')]}),30,theme);
  const a=body.controls.find(control=>control.key==='A')!,b=body.controls.find(control=>control.key==='B')!;
  assert.equal(body.lines.length,3);assert.equal(a.y,0);assert.equal(b.y,0);
  assert.equal(a.x<b.x,flexWrap==='wrap');
  for(const control of body.controls)assert.match(plainText(body.lines[control.y]!).slice(control.x),new RegExp('^\\[ '+control.key+' \\]'));
 }
});
test('growing nested boxes reflow their contents and column alignSelf overrides the container',()=>{
 const body=renderModPaneBody(jsx('Box',{height:6,children:[jsx('Box',{flexGrow:1,justifyContent:'flex-end',children:button('Nested')}),button('Footer')]}),20,theme);
 assert.equal(body.controls.find(control=>control.key==='Nested')!.y,4);
 assert.equal(body.controls.find(control=>control.key==='Footer')!.y,5);
 const aligned=renderModPaneBody(jsx('Box',{alignItems:'flex-start',children:button('A',{width:5,alignSelf:'flex-end'})}),20,theme);
 assert.equal(aligned.controls[0]!.x,15);
});

test('percentage heights resolve against the viewport and nested content boxes',()=>{
 const root=jsx('Box',{height:'100%',children:jsx('Box',{height:'50%',justifyContent:'flex-end',children:button('Half')})});
 const body=renderModPaneBody(root,20,theme,undefined,undefined,10);
 assert.equal(body.lines.length,10);assert.equal(body.controls.find(control=>control.key==='Half')?.y,4);
 const padded=renderModPaneBody(jsx('Box',{height:12,paddingY:1,borderStyle:'single',children:jsx('Box',{height:'50%',justifyContent:'flex-end',children:button('Content')})}),20,theme);
 assert.equal(padded.lines.length,12);assert.equal(padded.controls.find(control=>control.key==='Content')?.y,5);
 const resized=renderModPaneBody(root,20,theme,undefined,undefined,6);
 assert.equal(resized.lines.length,6);assert.equal(resized.controls.find(control=>control.key==='Half')?.y,2);
});

test('percentage bounds and zero heights clip both painting and hit regions',()=>{
 const body=renderModPaneBody(jsx('Box',{height:8,children:[jsx('Box',{height:'0%',children:button('Hidden')}),jsx('Box',{height:'100%',maxHeight:'50%',justifyContent:'flex-end',children:button('Visible')})]}),20,theme);
 assert.ok(!body.controls.some(control=>control.key==='Hidden'));
 assert.equal(body.controls.find(control=>control.key==='Visible')?.y,3);
 assert.doesNotMatch(plainText(body.lines.join('\n')),/Hidden/);
 assert.throws(()=>renderModPaneBody(jsx('Box',{height:'50%',children:button('Missing')}),20,theme),/altezza definita/);
 assert.throws(()=>renderModPaneBody(jsx('Box',{height:'auto'}),20,theme,undefined,undefined,10),/Dimensione flex/);
});

test('partially clipped absolute controls retain only visible hit regions and local offsets',()=>{
 const body=renderModPaneBody(jsx('Box',{height:2,children:jsx('Box',{position:'absolute',left:-2,top:0,width:8,height:1,children:button('Edge',{width:8})})}),10,theme);
 const control=body.controls.find(value=>value.key==='Edge')!;
 assert.equal(control.x,0);assert.equal(control.width,6);assert.equal(control.clipOffsetX,2);
 assert.match(plainText(body.lines[0]!),/^Edge/);
 const hidden=renderModPaneBody(jsx('Box',{height:2,children:jsx('Box',{position:'absolute',left:-20,top:0,width:8,height:1,children:button('Outside')})}),10,theme);
 assert.ok(!hidden.controls.some(value=>value.key==='Outside'));
});

test('nested clipping accumulates offsets and drops zero-area regions',async()=>{
 const {clipPaneControls}=await import('../src/tui/mod-pane-clip.js');
 const control={key:'client',kind:'ClientRegion' as const,x:-3,y:-2,width:10,height:8,props:{}};
 const first=clipPaneControls([control],{x:0,y:0,width:20,height:20});
 const next=clipPaneControls(first,{x:2,y:1,width:3,height:2})[0]!;
 assert.deepEqual([next.x,next.y,next.width,next.height,next.clipOffsetX,next.clipOffsetY],[2,1,3,2,5,3]);
 assert.deepEqual(clipPaneControls([control],{x:0,y:0,width:0,height:2}),[]);
});
