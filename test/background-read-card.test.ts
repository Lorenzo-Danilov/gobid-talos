import { test } from "node:test";
import assert from "node:assert/strict";
import { backgroundReadCard } from "../src/tui/background-read-card.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
import { BottomInput } from "../src/tui/bottom-input.js";
import { makeSink } from "../src/tui/repl.js";
import type { TuiTheme } from "../src/tui/branding.js";
import type { AgentEvent } from "../src/core/types.js";
import { getLanguage, setLanguage } from "../src/tui/i18n.js";
import { ReviewStore } from "../src/tui/review-store.js";
import { operationRow } from "../src/tui/shell-mode.js";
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

test("while a command is awaited its name appears once, in bold and with the moving sign", () => {
  const language = getLanguage(); setLanguage("it");
  const styled = new Proxy({}, { get: (_, key) => (text: string) => key === "bold" ? `\x1b[1m${text}\x1b[22m` : text }) as TuiTheme;
  for (const level of ["low", "medium", "high"] as const) {
    const task = { id: "shell3", command: "npm test", description: "Verifica dei commit uno per uno", output: "primo\nsecondo", status: "running" };
    const review = new ReviewStore(); review.begin("test");
    const input = new BottomInput({ review, promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null, onSubmit: async () => {}, onQuit: () => {}, verbosity: () => level,
      backgroundReadTask: id => id === task.id ? task : undefined,
      operationRow: (state, label, width, old, trailing) => operationRow(label, state === "ok" ? "success" : state === "error" ? "failure" : "running", width, styled, old, trailing) });
    const probe = input as unknown as { active: boolean; alternateScreen: boolean; frame: number; spinnerTimer: unknown; paintedRows: readonly string[]; cols(): number; rows(): number; render(): void; paint(rows: readonly string[]): void };
    probe.active = true; probe.alternateScreen = true; probe.cols = () => 100; probe.rows = () => 40; probe.paint = rows => { probe.paintedRows = rows; };
    const sink = makeSink(theme, () => 100, process.cwd(), {}, input);
    const send = (event: AgentEvent): void => { review.record(event); sink(event); };
    const call = (id: string, name: string, args: Record<string, unknown>): void => send({ type: "tool_call", call: { type: "tool_call", id, name, input: args } });
    const result = (callId: string, output: string): void => send({ type: "tool_result", result: { type: "tool_result", callId, output } });
    const named = (): string[] => { probe.render(); return probe.paintedRows.filter(row => plainText(row).includes(task.description)); };
    try {
      input.setTurnActive(true);
      call("before", "bash", { command: "ls", description: "Elenco dei file" }); result("before", "a.ts\nb.ts");
      call("launch", "bash", { command: task.command, description: task.description, background: true });
      result("launch", "comando in background [shell3]: npm test\nContinua a girare. Limite background: 1800s. Quando termina, leggi l'output con bash_output id=\"shell3\"; interrompilo con process_stop id=\"shell3\".");
      assert.equal(named().length, 1, level);
      call("outer", "execute", { mode: "call", tool: "bash_output", args: { id: task.id, wait: true } });
      send({ type: "tool_call", parentId: "outer", call: { type: "tool_call", id: "read", name: "bash_output", input: { id: task.id, wait: true } } } as AgentEvent);
      assert.equal(named().length, 1, level);
      assert.match(named()[0]!, /\x1b\[1mBash Verifica dei commit uno per uno\x1b\[22m · in esecuzione · 0s/);
      const view = probe.paintedRows.map(row => plainText(row).trimEnd()), at = view.findIndex(row => row.includes(task.description));
      assert.equal(view[at - 1], ""); assert.notEqual(view[at - 2], ""); assert.match(view[at + 1]!, /secondo · \+1 righe/);
      probe.spinnerTimer ??= setInterval(() => {}, 1e6);
      const signs = [0, 3, 6].map(frame => { probe.frame = frame; return plainText(named()[0]!).trim()[0]; });
      assert.deepEqual(signs, ["◇", "◈", "◆"]);
      send({ type: "tool_result", parentId: "outer", result: { type: "tool_result", callId: "read", output: "shell3 [done · uscita 0] npm test\nprimo\nsecondo" } } as AgentEvent);
      result("outer", "shell3 [done · uscita 0] npm test\nprimo\nsecondo");
      assert.ok(named().length && named().every(row => !/in esecuzione/.test(plainText(row))), level);
    } finally { clearInterval(probe.spinnerTimer as NodeJS.Timeout); sink.close(); input.setStatus(null); probe.active = false; }
  }
  setLanguage(language);
});
