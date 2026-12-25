import { test } from "node:test";
import assert from "node:assert/strict";
import type { AgentEvent, Message } from "../src/core/types.js";
import type { Session } from "../src/core/session.js";
import { BottomInput } from "../src/tui/bottom-input.js";
import { renderUserMessage, type TuiTheme } from "../src/tui/branding.js";
import { getLanguage, setLanguage } from "../src/tui/i18n.js";
import type { ScrollbackLine } from "../src/tui/native-scrollback.js";
import { makeSink } from "../src/tui/repl.js";
import { ReviewStore } from "../src/tui/review-store.js";
import { replaySession } from "../src/tui/session-replay.js";
import { operationRow } from "../src/tui/shell-mode.js";
import { PLAIN_CHAPTER_INK, applyTaskMark, beginChapter, chapterEntries, chapterHeader, chapterTime, openChapter, pauseChapter, plannedTasks, railLight,
  resumeChapter, settleChapter, taskMarks, type Chapters } from "../src/tui/task-chapters.js";
import { planTraceOf, planTraceRows } from "../src/tools/plan-trace.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
import type { TranscriptVerbosity } from "../src/tui/transcript-verbosity.js";

const plain = new Proxy({}, { get: () => (text: string) => text }) as TuiTheme;
const styled = new Proxy({}, { get: (_, key) => (text: string) => key === "bold" ? `\x1b[1m${text}\x1b[22m` : text }) as TuiTheme;
const PLAN = 'gruppo "Chat" [chat] pianificato (3 attivita):\n  T01 Leggere\n  T02 Scrivere\n  T03 Provare';
const marked = (id: string, state: string, title: string): string => `[chat] ${id} 0x0001 -> ${state} (${title})`;

interface Probe {
  active: boolean; alternateScreen: boolean; running: boolean; frame: number; scrollOffset: number; spinnerTimer: unknown; paintedRows: readonly string[];
  transcriptRows: Map<number, ScrollbackLine>;
  cols(): number; rows(): number; render(): void; paint(rows: readonly string[]): void; clickTranscript(entry: ScrollbackLine): void;
}

function chat(options: { level?: TranscriptVerbosity; columns?: number; rows?: number } = {}) {
  const { level = "low", columns = 100, rows = 50 } = options;
  const language = getLanguage(); setLanguage("it");
  const review = new ReviewStore(); review.begin("test");
  const input = new BottomInput({ review, promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null,
    onSubmit: async () => {}, onQuit: () => {}, verbosity: () => level,
    operationRow: (state, label, width, old, trailing) => operationRow(label, state === "ok" ? "success" : state === "error" ? "failure" : "running", width, styled, old, trailing) });
  const p = input as unknown as Probe;
  p.active = true; p.alternateScreen = true; p.cols = () => columns; p.rows = () => rows; p.paint = painted => { p.paintedRows = painted; };
  let clock = Date.now();
  const sink = makeSink(plain, () => columns, process.cwd(), {}, input, undefined, false, undefined, undefined, () => clock);
  const send = (event: AgentEvent): void => { review.record(event); sink(event); };
  let count = 0;
  const start = (name: string, args: Record<string, unknown>): string => {
    const id = "c" + count++;
    send({ type: "tool_call", call: { type: "tool_call", id, name, input: args } });
    return id;
  };
  const finish = (id: string, output = "ok", isError = false): void => send({ type: "tool_result", result: { type: "tool_result", callId: id, output, isError } });
  const run = (name: string, args: Record<string, unknown>, output = "ok", isError = false): void => finish(start(name, args), output, isError);
  const view = (): string => { p.render(); return p.paintedRows.map(row => plainText(row).trimEnd()).join("\n"); };
  return { input, p, send, start, finish, run, view,
    wait: (milliseconds: number) => { clock += milliseconds; },
    plan: () => run("gobidgroup_plan", { group: "chat", title: "Chat", tasks: ["Leggere", "Scrivere", "Provare"] }, PLAN),
    mark: (output: string) => run("gobidgroup_mark", { group: "chat", task: "T01" }, output),
    click: (pattern: RegExp) => {
      p.render();
      const entry = [...p.transcriptRows].find(([row]) => pattern.test(plainText(p.paintedRows[row - 1]!)))?.[1];
      assert.ok(entry, "no row matches " + pattern);
      p.clickTranscript(entry);
    },
    close: () => { input.setStatus(null); sink.close(); p.active = false; setLanguage(language); } };
}

test("the running task keeps its section open with one row per operation and folds when it is completed", () => {
  const f = chat();
  try {
    f.send({ type: "turn_start", turn: 1 });
    f.plan();
    f.mark(marked("T01", "running", "Leggere il codice"));
    f.run("read_file", { path: "src/a.ts" }, "uno\ndue");
    f.run("bash", { command: "git status", description: "Stato del ramo" }, "pulito");
    f.send({ type: "text", delta: "Trovato il punto da cambiare." });
    f.run("grep", { pattern: "x", path: "src" }, "a.ts:1: x");
    const open = f.view();
    assert.match(open, /^ [◐◓◑◒] Leggere il codice {2}1\/3$/m);
    assert.match(open, /^ │ ● {2}Legge[^\n]*a\.ts[^\n]*\n │ ● {2}Stato del ramo · pulito$/m);
    assert.match(open, /^ │ Trovato il punto da cambiare\.$/m);
    f.wait(72_000);
    f.run("gobidgroup_mark", { group: "chat", task: "T01", next: "T02" }, marked("T01", "completed", "Leggere il codice") + "\n" + marked("T02", "running", "Scrivere la modifica"));
    f.run("read_file", { path: "src/b.ts" }, "tre");
    const next = f.view();
    assert.match(next, /^ ✓ Leggere il codice {2}1\/3 · 1m 12s {2}▸ 3 operazioni\n [◐◓◑◒] Scrivere la modifica {2}2\/3\n │ ● {2}Legge[^\n]*b\.ts/m);
    assert.doesNotMatch(next, /Trovato il punto|a\.ts/);
  } finally { f.close(); }
});

test("a click reopens a finished section, a second click folds it again", () => {
  const f = chat();
  try {
    f.send({ type: "turn_start", turn: 1 });
    f.mark(marked("T01", "running", "Leggere"));
    f.send({ type: "text", delta: "Guardo il file." });
    f.run("read_file", { path: "a.ts" });
    f.mark(marked("T01", "completed", "Leggere"));
    f.send({ type: "text", delta: "Ecco il risultato." });
    f.send({ type: "done" });
    assert.match(f.view(), /✓ Leggere[^\n]*▸ 1 operazione\n\n ─{20,}\n\n Ecco il risultato\./);
    f.click(/✓ Leggere/);
    assert.match(f.view(), /✓ Leggere[^\n]*▾ chiudi\n │ Guardo il file\./);
    f.click(/✓ Leggere/);
    assert.doesNotMatch(f.view(), /Guardo il file/);
  } finally { f.close(); }
});

test("the final answer and messages from the user never end up inside a section", () => {
  const f = chat();
  try {
    f.send({ type: "turn_start", turn: 1 });
    f.mark(marked("T01", "running", "Leggere"));
    f.run("read_file", { path: "a.ts" });
    f.send({ type: "user_message", id: "u1", text: "guarda anche b.ts" } as AgentEvent);
    f.run("read_file", { path: "b.ts" });
    assert.match(f.view(), /^ ○ Leggere {2}▾ chiudi$/m);
    assert.match(f.view(), /^ [◐◓◑◒] Leggere {2}continua$/m);
    f.send({ type: "text", delta: "Mi fermo qui." });
    f.send({ type: "done" });
    assert.match(f.view(), /^ ○ Leggere {2}in pausa · continua/m);
    assert.match(f.view(), /^ Mi fermo qui\.$/m);
    f.send({ type: "turn_start", turn: 2 });
    f.mark(marked("T01", "completed", "Leggere"));
    const settled = f.view();
    assert.equal(settled.match(/^ ✓ Leggere/gm)?.length, 2, "both parts of the task are settled");
    assert.match(settled, /guarda anche b\.ts/);
    assert.match(settled, /^ Mi fermo qui\.$/m);
  } finally { f.close(); }
});

test("a long run shows its latest operations and a failed one says why", () => {
  const f = chat();
  try {
    f.send({ type: "turn_start", turn: 1 });
    for (let index = 0; index < 9; index++) f.run("read_file", { path: `f${index}.ts` });
    f.run("read_file", { path: "foto.png" }, "errore lettura: ENOENT: no such file or directory", true);
    const live = f.view();
    assert.match(live, /^ ▸ altre 4 prima$/m);
    assert.equal(live.match(/^ [●×] {2}Legge/gm)?.length, 6);
    assert.match(live, /× {2}Legge foto\.png · Non trovato/);
    f.click(/altre 4 prima/);
    assert.match(f.view(), /f0\.ts/);
    f.click(/^ ▾ /);
    f.send({ type: "done" });
    assert.equal(f.view().match(/^ ▸ /gm)?.length, 1, "one row when the turn is over");
  } finally { f.close(); }
});

test("the title of a long running section stays under the request while its rows scroll away", () => {
  const f = chat({ rows: 24 });
  try {
    f.input.write(renderUserMessage("sistema la chat", plain, 100));
    f.send({ type: "turn_start", turn: 1 });
    f.mark(marked("T01", "running", "Leggere tutto"));
    for (let index = 0; index < 20; index++) { f.send({ type: "text", delta: `Passo ${index}.` }); f.run("read_file", { path: `f${index}.ts` }); }
    const rows = f.view().split("\n");
    assert.equal(rows.filter(row => /[◐◓◑◒] Leggere tutto/.test(row)).length, 1);
    assert.ok(rows.findIndex(row => /Leggere tutto/.test(row)) < 5);
    assert.ok(rows.some(row => /f19\.ts/.test(row)));
  } finally { f.close(); }
});

test("a section right after the request shows its title and every operation", () => {
  const f = chat();
  try {
    f.input.write(renderUserMessage("sistema la chat", plain, 100));
    f.send({ type: "turn_start", turn: 1 });
    f.mark(marked("T01", "running", "Leggere"));
    f.run("read_file", { path: "a.ts" });
    f.run("read_file", { path: "b.ts" });
    assert.match(f.view(), /sistema la chat[^\n]*\n\n [◐◓◑◒] Leggere\n │ [^\n]*a\.ts[^\n]*\n │ [^\n]*b\.ts/);
  } finally { f.close(); }
});

test("a section does not fold under someone who is reading above", () => {
  const f = chat({ rows: 20 });
  try {
    f.send({ type: "turn_start", turn: 1 });
    f.mark(marked("T01", "running", "Leggere"));
    for (let index = 0; index < 20; index++) { f.send({ type: "text", delta: `Passo ${index}.` }); f.run("read_file", { path: `f${index}.ts` }); }
    f.view();
    f.p.scrollOffset = 20;
    const reading = f.view();
    f.mark(marked("T01", "completed", "Leggere"));
    f.send({ type: "done" });
    const top = (view: string): string => view.split("\n").slice(0, 12).join("\n");
    assert.equal(top(f.view()), top(reading));
    f.p.scrollOffset = 0;
    assert.match(f.view(), /✓ Leggere[^\n]*▸ 20 operazioni/);
  } finally { f.close(); }
});

test("moving signs change with the frame and never change the width of a row", () => {
  const f = chat();
  try {
    f.input.setStatus("Legge");
    f.send({ type: "turn_start", turn: 1 });
    f.mark(marked("T01", "running", "Leggere"));
    f.start("bash", { command: "npm test", description: "Prova" });
    const seen = new Set<string>();
    let widths = "";
    for (let frame = 0; frame < 24; frame++) {
      f.p.frame = frame;
      const rows = f.view().split("\n"), title = rows.find(row => /Leggere/.test(row))!, operation = rows.find(row => /Prova/.test(row) && row.startsWith(" │"))!;
      seen.add(title[1]! + operation[3]!);
      const measured = `${terminalWidth(title)}:${terminalWidth(operation)}`;
      assert.equal(widths ||= measured, measured);
    }
    assert.ok(seen.size >= 4);
  } finally { f.close(); }
});

test("no row leaves the window at any width, open or folded", () => {
  for (const columns of [36, 60, 100, 150]) {
    const f = chat({ columns });
    try {
      f.send({ type: "turn_start", turn: 1 });
      f.plan();
      f.mark(marked("T01", "running", "Leggere il codice della chat e capire dove si disegnano le righe"));
      f.send({ type: "text", delta: "Una frase abbastanza lunga da andare a capo in ogni finestra stretta, con parole normali." });
      f.run("bash", { command: "npm run typecheck -- --pretty false", description: "Controlla i tipi di tutto il progetto" }, "errore TS1 ".repeat(20), true);
      f.input.write("x".repeat(columns * 2));
      for (const row of f.view().split("\n")) assert.ok(terminalWidth(row) < columns, `${columns}: ${row}`);
      f.mark(marked("T01", "completed", "Leggere il codice della chat e capire dove si disegnano le righe"));
      const row = f.view().split("\n").find(line => line.startsWith(" ✓"))!;
      assert.match(row, /^ ✓ Leggere/);
      assert.ok(terminalWidth(row) < columns);
    } finally { f.close(); }
  }
});

test("the high level never folds a finished section", () => {
  const f = chat({ level: "high" });
  try {
    f.send({ type: "turn_start", turn: 1 });
    f.mark(marked("T01", "running", "Leggere"));
    f.send({ type: "text", delta: "Guardo il file." });
    f.mark(marked("T01", "completed", "Leggere"));
    assert.match(f.view(), /✓ Leggere[^\n]*\n │ Guardo il file\./);
  } finally { f.close(); }
});

test("a reopened chat shows the same sections, also when the marks come from a program", () => {
  const f = chat();
  try {
    const call = (id: string, name: string, input: Record<string, unknown>) => ({ type: "tool_call" as const, id, name, input });
    const outcome = (callId: string, output: string) => ({ role: "tool" as const, content: [{ type: "tool_result" as const, callId, output }] });
    const code = "await tools.gobidgroup_mark({})";
    const messages: Message[] = [
      { role: "user", content: [{ type: "text", text: "sistema" }] },
      { role: "assistant", content: [call("p", "gobidgroup_plan", { tasks: ["a", "b", "c"] })] }, outcome("p", PLAN),
      { role: "assistant", content: [call("m1", "execute", { mode: "call", tool: "gobidgroup_mark", args: { task: "T01" } })] }, outcome("m1", marked("T01", "running", "Leggere")),
      { role: "assistant", content: [{ type: "text", text: "Guardo il file." }, call("r", "read_file", { path: "a.ts" })] }, outcome("r", "uno"),
      { role: "assistant", content: [call("m2", "execute", { mode: "program", code })] },
      outcome("m2", marked("T01", "completed", "Leggere") + "\n" + marked("T02", "running", "Scrivere")),
      { role: "assistant", content: [{ type: "text", text: "Scrivo la modifica." }, call("w", "read_file", { path: "b.ts" })] }, outcome("w", "due"),
      { role: "assistant", content: [{ type: "text", text: "Ecco fatto." }] },
    ];
    const session = { nodeChain: () => messages.map((message, index) => ({ id: String(index), message, ts: 1000 + index * 1000 })), activityArchives: () => [], entries: () => [] } as unknown as Session;
    (f.input.review as ReviewStore).reset(messages);
    replaySession(session, f.input, plain, 100);
    const view = f.view();
    assert.match(view, /^ ✓ Leggere {2}1\/3 · \d+s {2}▸ 2 operazioni\n ○ Scrivere {2}2\/3 · in pausa/m);
    assert.match(view, /^ │ Scrivo la modifica\.$/m);
    assert.match(view, /^ Ecco fatto\.$/m);
    assert.doesNotMatch(view, /Guardo il file/);
  } finally { f.close(); }
});

test("a program that says nothing about the list still leaves its sections in a reopened chat", () => {
  const f = chat();
  try {
    const call = (id: string, name: string, input: Record<string, unknown>) => ({ type: "tool_call" as const, id, name, input });
    const silent = (callId: string, planTrace: readonly string[]) => ({ role: "tool" as const, content: [{ type: "tool_result" as const, callId, output: "→ fatto", isError: false, structuredContent: { planTrace } }] });
    const messages: Message[] = [
      { role: "user", content: [{ type: "text", text: "sistema" }] },
      { role: "assistant", content: [call("a", "execute", { mode: "program", code: "await prepara()" })] },
      silent("a", [...planTraceRows("gobidgroup_plan", PLAN), ...planTraceRows("gobidgroup_mark", marked("T01", "running", "Leggere"))]),
      { role: "assistant", content: [{ type: "text", text: "Guardo il file." }, call("r", "read_file", { path: "a.ts" })] },
      { role: "tool", content: [{ type: "tool_result", callId: "r", output: "uno", isError: false }] },
      { role: "assistant", content: [call("b", "execute", { mode: "program", code: "await chiudi()" })] },
      silent("b", planTraceRows("gobidgroup_mark", marked("T01", "completed", "Leggere"))),
      { role: "assistant", content: [{ type: "text", text: "Ecco fatto." }] },
    ];
    const session = { nodeChain: () => messages.map((message, index) => ({ id: String(index), message, ts: 1000 + index * 1000 })), activityArchives: () => [], entries: () => [] } as unknown as Session;
    (f.input.review as ReviewStore).reset(messages);
    replaySession(session, f.input, plain, 100);
    const view = f.view();
    assert.match(view, /^ ✓ Leggere {2}1\/3/m);
    assert.doesNotMatch(view, /Guardo il file/);
    assert.match(view, /^ Ecco fatto\.$/m);
  } finally { f.close(); }
});

test("a program that closes a task and opens the next one never hides the work that follows", () => {
  const f = chat();
  try {
    const call = (id: string, name: string, input: Record<string, unknown>) => ({ type: "tool_call" as const, id, name, input });
    const outcome = (callId: string, output: string, planTrace?: readonly string[]) => ({ role: "tool" as const, content: [{ type: "tool_result" as const, callId, output, isError: false, ...(planTrace ? { structuredContent: { planTrace } } : {}) }] });
    const messages: Message[] = [
      { role: "user", content: [{ type: "text", text: "sistema" }] },
      { role: "assistant", content: [call("a", "gobidgroup_mark", { task: "T01", status: "running" })] }, outcome("a", marked("T01", "running", "Leggere")),
      { role: "assistant", content: [call("r", "read_file", { path: "a.ts" })] }, outcome("r", "uno"),
      { role: "assistant", content: [call("p", "execute", { mode: "program", code: "await avanti()" })] },
      outcome("p", "ok", [marked("T01", "completed", "Leggere"), marked("T02", "running", "Scrivere")]),
      { role: "assistant", content: [call("e", "execute", { mode: "call", tool: "edit_file", args: { path: "README.md", old_string: "a", new_string: "b" } })] }, outcome("e", "modificato: README.md"),
    ];
    const session = { nodeChain: () => messages.map((message, index) => ({ id: String(index), message, ts: 1000 + index * 1000 })), activityArchives: () => [], entries: () => [] } as unknown as Session;
    (f.input.review as ReviewStore).reset(messages);
    replaySession(session, f.input, plain, 100);
    const { chapters } = f.input as unknown as { chapters: Chapters };
    assert.ok(chapters[1]!.first > chapters[0]!.last!, "sections never overlap");
    assert.match(f.view(), /^ ✓ Leggere[^\n]*\n ○ Scrivere[^\n]*\n │ [^\n]*README\.md/m);
  } finally { f.close(); }
});

test("a program that only updates the list does not reopen the previous task after a message", () => {
  const f = chat();
  try {
    const call = (id: string, name: string, input: Record<string, unknown>) => ({ type: "tool_call" as const, id, name, input });
    const messages: Message[] = [
      { role: "user", content: [{ type: "text", text: "sistema" }] },
      { role: "assistant", content: [call("a", "gobidgroup_mark", { task: "T01", status: "running" })] },
      { role: "tool", content: [{ type: "tool_result", callId: "a", output: marked("T01", "running", "Leggere"), isError: false }] },
      { role: "assistant", content: [call("r", "read_file", { path: "a.ts" })] },
      { role: "tool", content: [{ type: "tool_result", callId: "r", output: "uno", isError: false }] },
      { role: "user", content: [{ type: "text", text: "fai in fretta" }] },
      { role: "assistant", content: [call("p", "execute", { mode: "program", code: "await avanti()" })] },
      { role: "tool", content: [{ type: "tool_result", callId: "p", output: "ok", isError: false, structuredContent: {
        toolsUsed: [{ name: "gobidgroup_mark", count: 1 }], planTrace: [marked("T01", "completed", "Leggere"), marked("T02", "running", "Scrivere")] } }] },
      { role: "assistant", content: [call("w", "read_file", { path: "b.ts" })] },
      { role: "tool", content: [{ type: "tool_result", callId: "w", output: "due", isError: false }] },
    ];
    const session = { nodeChain: () => messages.map((message, index) => ({ id: String(index), message, ts: 1000 + index * 1000 })), activityArchives: () => [], entries: () => [] } as unknown as Session;
    (f.input.review as ReviewStore).reset(messages);
    replaySession(session, f.input, plain, 100);
    const view = f.view();
    assert.equal(view.match(/^ ✓ Leggere/gm)?.length, 1);
    assert.doesNotMatch(view, /continua/);
    assert.match(view, /^ ○ Scrivere[^\n]*\n │ ▸ Legge b\.ts$/m, "the program itself leaves no row, as in the live chat");
  } finally { f.close(); }
});

test("only list changes are kept for a reopened chat, never the files attached to them", () => {
  const output = marked("T01", "running", "Leggere") + "\nskill abbinate: x\n" + marked("T09", "running", "Finta");
  assert.deepEqual(planTraceRows("gobidgroup_mark", output), [marked("T01", "running", "Leggere")]);
  assert.deepEqual(planTraceRows("gobidgroup_plan", PLAN), ['gruppo "Chat" [chat] pianificato (3 attivita):']);
  assert.deepEqual(planTraceRows("read_file", output), []);
  assert.equal(planTraceOf({}), undefined);
});

test("lists planned one after the other stay together", () => {
  const f = chat();
  try {
    f.send({ type: "turn_start", turn: 1 });
    f.send({ type: "text", delta: "Mi organizzo." });
    for (const title of ["Rilascio", "Annuncio"]) f.run("gobidgroup_plan", { group: title, title, tasks: ["a"] }, `gruppo "${title}" [x] pianificato (1 attivita):`);
    assert.match(f.view(), /^ Mi organizzo\.\n\n[^\n]*Lista attività Rilascio · 1 attività[^\n]*\n[^\n]*Lista attività Annuncio · 1 attività/m);
  } finally { f.close(); }
});

test("marks are read from the first lines only, never from files attached to the answer", () => {
  const output = marked("T01", "completed", "Leggere (tutto)") + "\n" + marked("T02", "running", "Scrivere") + "\nfile pre-caricati per questa attivita:\n" + marked("T09", "running", "Finta");
  assert.deepEqual(taskMarks(output).map(({ task, state }) => [task.id, task.title, state]), [["T01", "Leggere (tutto)", "completed"], ["T02", "Scrivere", "running"]]);
  assert.deepEqual(taskMarks("attivita bloccata dalle dipendenze"), []);
  assert.deepEqual(plannedTasks(PLAN), { group: "chat", total: 3 });
  assert.deepEqual(plannedTasks('gruppo "B" [b] (dopo "a") pianificato (2 attivita):'), { group: "b", total: 2 });
});

test("sections never overlap and count only the time spent working", () => {
  const a = { group: "g", id: "T01", title: "A" }, b = { group: "g", id: "T02", title: "B" };
  let chapters: Chapters = beginChapter([], a, 1, 0);
  assert.equal(beginChapter(chapters, a, 5, 10), chapters, "marking twice changes nothing");
  chapters = pauseChapter(chapters, 5, 1000);
  chapters = resumeChapter(chapters, 5, 9000);
  assert.equal(chapters.length, 1, "nothing was written in between");
  chapters = settleChapter(chapters, a, "completed", 8, 10_000);
  assert.equal(chapterTime(chapters[0]!, 99_000), 2000);
  chapters = applyTaskMark(chapters, { task: b, state: "running" }, 8, 10_000);
  assert.deepEqual(chapters.map(({ first, last }) => [first, last]), [[1, 7], [8, undefined]]);
  assert.equal(openChapter(chapters)?.id, "T02");
  assert.equal(settleChapter(chapters, { ...a, id: "T07" }, "completed", 9, 0), chapters);
});

test("folded sections stack like a checklist and rows outside keep their place", () => {
  const task = (id: string) => ({ group: "g", id, title: id });
  let chapters = settleChapter(beginChapter([], task("T01"), 2, 0), task("T01"), "completed", 4, 0);
  chapters = settleChapter(beginChapter(chapters, task("T02"), 4, 0), task("T02"), "completed", 6, 0);
  const source = ["prima", "", "a", "b", "", "dopo"].map((text, index) => ({ id: index + 1, text }));
  const layer = { columns: 40, ink: PLAIN_CHAPTER_INK, cache: new WeakMap<ScrollbackLine, readonly ScrollbackLine[]>() };
  const show = (open: boolean) => chapterEntries(source, chapters, { ...layer, isOpen: () => open }).map(entry => entry.chapter ? "#" + entry.chapter : entry.text);
  assert.deepEqual(show(false), ["prima", "", "#1", "#2", "", "dopo"]);
  assert.deepEqual(show(true), ["prima", "", "#1", " │a", "", "#2", " │b", "", "dopo"]);
  assert.equal(chapterEntries(source, [], { ...layer, isOpen: () => true }), source, "no tasks, no work");
});

test("narrow titles give up details before words and the light runs down the bar", () => {
  const language = getLanguage(); setLanguage("it");
  try {
    const [chapter] = settleChapter(beginChapter([], { group: "g", id: "T01", title: "Riscrivere la barra di stato", total: 4 }, 1, 0), { group: "g", id: "T01", title: "" }, "completed", 2, 65_000);
    const header = (columns: number) => chapterHeader(chapter!, { columns, frame: 0, now: 0, operations: 5, open: false, ink: PLAIN_CHAPTER_INK, button: text => text });
    assert.equal(header(100), " ✓ Riscrivere la barra di stato  1/4 · 1m 5s  ▸ 5 operazioni");
    assert.match(header(34), /^ ✓ Riscrivere/);
    for (let columns = 8; columns < 100; columns++) assert.ok(terminalWidth(header(columns)) < columns);
    assert.equal(railLight(4, 4, 20), 1);
    assert.ok(railLight(3, 4, 20) > railLight(2, 4, 20));
    assert.equal(railLight(5, 4, 20), 0);
  } finally { setLanguage(language); }
});
