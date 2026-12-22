import { test } from "node:test";
import assert from "node:assert/strict";
import { backgroundReadCard } from "../src/tui/background-read-card.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
import { BottomInput } from "../src/tui/bottom-input.js";
import { makeSink } from "../src/tui/repl.js";
import type { TuiTheme } from "../src/tui/branding.js";
const theme = new Proxy({}, { get: () => (s: string) => s }) as TuiTheme;

test("background read preview identifies the process, limits output to four rows and masks secrets", () => {
  const secret = "sk-proj-" + "a".repeat(40);
  const task = { id: "shl-test", command: "python probe.py", output: "discard-one\ndiscard-two\nthird\nfourth\nfifth\n" + secret, status: "running" };
  for (const width of [24, 80]) {
    const rows = backgroundReadCard(task, width, 18000);
    const text = plainText(rows.join("\n"));
    assert.match(text, /python probe\.py/); assert.doesNotMatch(text, /shl-test/);
    assert.doesNotMatch(text, /discard-one|discard-two/);
    assert.doesNotMatch(text, new RegExp(secret));
    assert.equal(rows.filter(row => plainText(row).startsWith("   │ ")).length, 4);
    for (const row of rows) assert.ok(terminalWidth(row) < width);
  }
  assert.match(plainText(backgroundReadCard({ ...task, output: "" }, 100, 0).join("\n")), /Nessun output|No output/);
});

test("active output reads show local updates while waiting and clean up without persisting progress", () => {
  const task = { id: "shl-test", command: "python probe.py", output: "first line", status: "running" };
  const input = new BottomInput({ promptText: () => ">", footerLines: () => [], hint: () => "", completion: () => null,
    onSubmit: async () => {}, onQuit: () => {}, backgroundReadTask: id => id === task.id ? task : undefined });
  const probe = input as unknown as { active: boolean; render(): void; backgroundReadingRows(columns: number): readonly string[]; log: string[] };
  probe.active = true; probe.render = () => {};
  const sink = makeSink(theme, () => 100, process.cwd(), {}, input);
  const view = () => plainText(probe.backgroundReadingRows(100).join("\n"));
  try {
    sink({ type: "tool_call", call: { type: "tool_call", id: "read", name: "bash_output", input: { id: task.id } } });
    assert.match(view(), /python probe.py/); assert.match(view(), /first line/);
    const saved = [...probe.log];
    task.output += "\nsecond line";
    assert.match(view(), /second line/); assert.deepEqual(probe.log, saved);
    sink({ type: "tool_result", result: { type: "tool_result", callId: "read", output: "shl-test [running]" } });
    assert.equal(view(), "");
    sink({ type: "tool_call", call: { type: "tool_call", id: "read-again", name: "bash_output", input: { id: task.id } } });
    sink.close(); assert.equal(view(), "");
  } finally { sink.close(); input.setStatus(null); probe.active = false; }
});

test("live command monitoring never claims to read a finished result before the process exits",()=>{
 const task={id:"shell118",command:"python download.py",description:"Download assets",output:"ok",status:"running"};
 const input=new BottomInput({promptText:()=>">",footerLines:()=>[],hint:()=>"",completion:()=>null,onSubmit:async()=>{},onQuit:()=>{},backgroundReadTask:()=>task});
 const probe=input as unknown as {active:boolean;render():void;displayCols():number;statusLine():string;backgroundReadingRows(columns:number):readonly string[]};
 probe.active=true;probe.render=()=>{};probe.displayCols=()=>120;
 const sink=makeSink(theme,()=>120,process.cwd(),{},input);
 try {
  sink({type:"tool_call",call:{type:"tool_call",id:"waiting",name:"bash_output",input:{id:task.id}}});
  for(const width of [30,80,120]) {
   const rows=probe.backgroundReadingRows(width),text=plainText(rows.join("\n"));
   assert.match(text,/In esecuzione|Comando in esecuzione|Running|Command running/);
   assert.doesNotMatch(text,/Reading output|Lettura output|Risultato|Result/);
   for(const row of rows)assert.ok(terminalWidth(row)<width);
  }
  assert.match(plainText(probe.statusLine()),/In attesa|Waiting/);
  task.status="done";
  assert.match(plainText(probe.backgroundReadingRows(120).join("\n")),/Risultato del comando|Command result/);
  assert.match(plainText(probe.statusLine()),/Risultato pronto|Result ready/);
  task.output="";
  assert.doesNotMatch(plainText(probe.backgroundReadingRows(120).join("\n")),/attendo|waiting|still running/);
 } finally {sink.close();input.setStatus(null);probe.active=false;}
});
