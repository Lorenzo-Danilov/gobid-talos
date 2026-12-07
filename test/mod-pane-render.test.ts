import { test } from "node:test";
import assert from "node:assert/strict";
import { jsx, Fragment, resolveModUiElements } from "../src/plugins/mod-ui-tree.js";
import { renderModPaneBody } from "../src/tui/mod-pane-render.js";
import { makeTheme } from "../src/tui/branding.js";
import { DEFAULT_UI } from "../src/core/config.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
const theme = makeTheme(DEFAULT_UI, GOBIDGROUP_DARK);

test("mod pane trees keep separate control hit regions and fit narrow, medium and wide terminals", async () => {
  const { Box, Text, Button, Input, Select } = await resolveModUiElements({ surface: "terminal", component: "Pane" });
  const tree = Box!({ gap: 1, children: [Text!({ bold: true, color: "lime", children: "Professional panel" }),
    Box!({ flexDirection: "row", gap: 2, children: [Button!({ key: "one", label: "Overview" }), Button!({ key: "two", label: "Details" })] }),
    Input!({ key: "search", label: "Search", value: "Unicode 日本語" }),
    Select!({ key: "mode", label: "Mode", value: "classic", options: [{ label: "Classic", value: "classic" }] }),
    Text!({ color: "#adbb53", children: "A paragraph that wraps cleanly at different terminal widths." })] });
  for (const width of [16, 32, 80, 160]) {
    const result = renderModPaneBody(tree, width, theme, "two");
    assert.equal(result.controls.length, 4); assert.equal(result.controls[0]!.y, result.controls[1]!.y);
    assert.ok(result.controls[1]!.x >= result.controls[0]!.x + result.controls[0]!.width);
    for (const line of result.lines) assert.ok(terminalWidth(line) <= width, `${width}: ${plainText(line)}`);
    for (const control of result.controls) assert.ok(control.x >= 0 && control.width > 0 && control.x + control.width <= width);
    assert.match(plainText(result.lines.join("\n")), /Classic/);
  }
});
test("fragments, padding, borders and raw terminal escape sequences cannot overflow the pane", () => {
  const tree = jsx("Box", { width: "100%", borderStyle: "single", padding: 1, children: jsx(Fragment, { children: [jsx("Text", { children: "\u001b[2Junsafe control" }), jsx("Button", { key: "apply", label: "Apply" })] }) });
  for (const width of [8, 24, 80]) {
    const rendered = renderModPaneBody(tree, width, theme);
    assert.ok(rendered.lines.every(line => terminalWidth(line) <= width)); assert.doesNotMatch(rendered.lines.join("\n"), /\u001b\[2J/);
  }
});
test("unsupported surfaces, duplicate keys and cyclic trees fail explicitly", () => {
  assert.throws(() => resolveModUiElements({ surface: "desktop", component: "Pane" }), /non supportata/);
  const elements = resolveModUiElements({ surface: "terminal", component: "Pane" });
  assert.throws(() => elements["Svg"], /non supportato/);
  assert.throws(() => renderModPaneBody(jsx("Box", { children: [jsx("Button", { key: "same" }), jsx("Button", { key: "same" })] }), 40, theme), /duplicata/);
  const cyclic: any = { type: "Box", props: {} }; cyclic.props.children = cyclic;
  assert.throws(() => renderModPaneBody(cyclic, 40, theme), /limiti/);
});

test('layout dimensions, margins and alignment keep control hitboxes attached to the drawn cells',()=>{
 const theme=makeTheme(DEFAULT_UI,GOBIDGROUP_DARK);
 const element=(type:string,props:Record<string,unknown>)=>({type,props});
 for(const columns of [20,40,100]){
  const body=renderModPaneBody(element('Box',{width:columns,maxHeight:8,marginLeft:2,marginTop:1,alignItems:'flex-end',children:[
   element('Text',{width:10,textAlign:'right',children:'Title'}),element('Button',{key:'save',width:8,label:'Save'})]}),columns,theme);
  assert.ok(body.lines.every(line=>terminalWidth(line)<=columns));
  const control=body.controls[0]!;assert.match(plainText(body.lines[control.y]!).slice(control.x),/^\[ Save \]/);
 }
 const centered=renderModPaneBody(element('Text',{width:10,textAlign:'center',children:'Hi'}),10,theme);assert.equal(plainText(centered.lines[0]!),'    Hi');
 const right=renderModPaneBody(element('Text',{width:10,textAlign:'right',children:'Hi'}),10,theme);assert.equal(plainText(right.lines[0]!),'        Hi');
 const hidden=renderModPaneBody(element('Button',{key:'hidden',label:'Hidden',display:'none',margin:3}),20,theme);assert.deepEqual(hidden,{lines:[],controls:[]});
 const clipped=renderModPaneBody(element('Box',{maxHeight:1,children:[element('Button',{key:'one',label:'One'}),element('Button',{key:'two',label:'Two'})]}),20,theme);assert.equal(clipped.lines.length,1);assert.deepEqual(clipped.controls.map(c=>c.key),['one']);
 const row=renderModPaneBody(element('Box',{flexDirection:'row',alignItems:'flex-end',children:[element('Text',{children:'A\nB\nC'}),element('Button',{key:'bottom',label:'Bottom'})]}),30,theme);assert.equal(row.controls[0]!.y,2);
 assert.throws(()=>renderModPaneBody(element('Text',{height:10000000,children:'x'}),20,theme),/Altezza/);
 assert.throws(()=>renderModPaneBody(element('Text',{textAlign:'diagonal',children:'x'}),20,theme),/Allineamento/);
});

test('justifyContent distributes free cells inside the border and keeps mouse targets aligned',()=>{
 const text=(children:string,width?:number)=>jsx('Text',{children,...(width?{width}:{})});
 const button=(key:string,label:string,width:number)=>jsx('Button',{key,label,width});
 const column=renderModPaneBody(jsx('Box',{height:7,width:20,borderStyle:'single',paddingTop:1,justifyContent:'center',children:[text('Title'),button('go','Go',6)]}),20,theme);
 assert.equal(column.lines.length,7);assert.equal(column.controls[0]!.y,4);assert.match(plainText(column.lines[4]!).slice(column.controls[0]!.x),/^\[ Go \]/);
 const row=renderModPaneBody(jsx('Box',{width:20,flexDirection:'row',justifyContent:'space-between',children:[button('a','A',5),button('b','B',5)]}),20,theme);
 assert.deepEqual(row.controls.map(c=>c.x),[0,15]);assert.match(plainText(row.lines[0]!).slice(15),/^\[ B \]/);
 for(const justifyContent of ['flex-start','center','flex-end','space-between','space-around','space-evenly']){
  const body=renderModPaneBody(jsx('Box',{height:10,width:20,justifyContent,children:[button('a','A',5),button('b','B',5)]}),20,theme);
  assert.equal(body.lines.length,10);for(const control of body.controls)assert.match(plainText(body.lines[control.y]!).slice(control.x),/^\[ [AB] \]/);
 }
});
