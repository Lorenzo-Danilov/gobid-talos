import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_UI } from "../src/core/config.js";
import type { AgentEvent, Message, ToolCallPart } from "../src/core/types.js";
import type { Session } from "../src/core/session.js";
import { BottomInput } from "../src/tui/bottom-input.js";
import { makeTheme } from "../src/tui/branding.js";
import { fileChangeDiff, fileChangeRows } from "../src/tui/file-change-rows.js";
import { getLanguage, setLanguage } from "../src/tui/i18n.js";
import type { ScrollbackLine } from "../src/tui/native-scrollback.js";
import { makeSink } from "../src/tui/repl.js";
import { fileEntries } from "../src/tui/review-files.js";
import { ReviewStore } from "../src/tui/review-store.js";
import { replaySession } from "../src/tui/session-replay.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";

const theme = makeTheme(DEFAULT_UI, GOBIDGROUP_DARK);
const short = { path: "src/a.ts", old_string: "const a = 1;\n", new_string: "const a = 2;\n" };
const long = { path: "src/b.ts", old_string: "const b = 1;\n", new_string: Array.from({ length: 9 }, (_, index) => `const b${index} = ${index};`).join("\n") + "\n" };

interface Probe {
  active: boolean; alternateScreen: boolean; paintedRows: readonly string[]; transcriptRows: Map<number, ScrollbackLine>;
  cols(): number; rows(): number; render(): void; paint(rows: readonly string[]): void; clickTranscript(entry: ScrollbackLine): void;
}

function screen(columns: number) {
  const review = new ReviewStore();
  const input = new BottomInput({ review, promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null, onSubmit: async () => {}, onQuit: () => {}, verbosity: () => "low" });
  const p = input as unknown as Probe;
  p.active = true; p.alternateScreen = true; p.cols = () => columns; p.rows = () => 60; p.paint = rows => { p.paintedRows = rows; };
  const raw = (): readonly string[] => { p.render(); return p.paintedRows; };
  return { review, input, p, raw, view: () => raw().map(row => plainText(row).trimEnd()).join("\n"), close: () => { p.active = false; input.setStatus(null); } };
}

const wrapped = (id: string, name: string, args: Record<string, unknown>): ToolCallPart => ({ type: "tool_call", id, name: "execute", input: { mode: "call", revision: "r", tool: name, args } });
const direct = (id: string, name: string, input: Record<string, unknown>): ToolCallPart => ({ type: "tool_call", id, name, input });
const outcome = (callId: string, output: string, isError = false): Message => ({ role: "tool", content: [{ type: "tool_result", callId, output, isError }] });

function reopened(calls: readonly { readonly call: ToolCallPart; readonly output: string; readonly isError?: boolean }[], columns = 100) {
  const messages: Message[] = [{ role: "user", content: [{ type: "text", text: "sistema" }] },
    ...calls.flatMap(({ call, output, isError }): Message[] => [{ role: "assistant", content: [call] }, outcome(call.id, output, isError)]),
    { role: "assistant", content: [{ type: "text", text: "Ecco fatto." }] }];
  const session = { nodeChain: () => messages.map((message, index) => ({ id: String(index), message, ts: 1000 + index })), activityArchives: () => [], entries: () => [] } as unknown as Session;
  const s = screen(columns);
  s.review.reset(messages);
  replaySession(session, s.input, theme, columns);
  return s;
}

function inItalian(run: () => void): void {
  const language = getLanguage(); setLanguage("it");
  try { run(); } finally { setLanguage(language); }
}

const changeRows = (rows: readonly string[]): readonly string[] => {
  const from = rows.findIndex(row => /\[ modificato \]/.test(plainText(row)));
  return rows.slice(from, from + 6);
};

test("a reopened chat draws the changed lines exactly like the live one", () => inItalian(() => {
  for (const change of [short, long]) {
    const live = screen(100), sink = makeSink(theme, () => 100, process.cwd(), {}, live.input);
    const send = (event: AgentEvent): void => { live.review.record(event); sink(event); };
    live.review.begin("sistema");
    send({ type: "tool_call", call: direct("e", "edit_file", change) });
    send({ type: "tool_result", result: { type: "tool_result", callId: "e", output: "modificato: " + change.path, isError: false } });
    send({ type: "done" });
    const expected = changeRows(live.raw());
    assert.match(plainText(expected[0]!), /\[ modificato \] src\/[ab]\.ts {3}\+\d −1/);
    for (const call of [direct("e", "edit_file", change), wrapped("e", "edit_file", change)]) {
      const again = reopened([{ call, output: "modificato: " + change.path }]);
      assert.deepEqual(changeRows(again.raw()).slice(0, 4), expected.slice(0, 4), call.name);
      again.close();
    }
    sink.close(); live.close();
  }
}));

test("the rest of a long change opens and closes with a click", () => inItalian(() => {
  const f = reopened([{ call: wrapped("e", "edit_file", long), output: "modificato: src/b.ts" }]);
  const click = (pattern: RegExp): void => {
    f.p.render();
    const entry = [...f.p.transcriptRows].find(([row]) => pattern.test(plainText(f.p.paintedRows[row - 1]!)))?.[1];
    assert.ok(entry, "no row matches " + pattern);
    f.p.clickTranscript(entry);
  };
  try {
    assert.match(f.view(), /▸ altre 6 righe/);
    assert.doesNotMatch(f.view(), /const b8 = 8/);
    click(/▸ altre 6 righe/);
    assert.match(f.view(), /const b8 = 8/);
    assert.match(f.view(), /Ecco fatto\./);
  } finally { f.close(); }
}));

test("a rewritten file shows what was written without inventing a comparison", () => inItalian(() => {
  const f = reopened([
    { call: wrapped("w", "write_file", { path: "note.md", content: "uno\ndue\n" }), output: "scritto: note.md" },
    { call: direct("a", "write_file", { path: "note.md", content: "tre\n", append: true }), output: "accodato: note.md" },
  ]);
  try {
    assert.match(f.view(), /\[ scritto \] note\.md {3}\+2\n[^\n]*1 {3}uno\n[^\n]*2 {3}due/);
    assert.match(f.view(), /\[ aggiunto \] note\.md {3}\+1 −0\n[^\n]*1 \+ tre/);
    assert.doesNotMatch(f.view(), /creato/);
  } finally { f.close(); }
}));

test("failed changes and values from the vault never show a comparison", () => inItalian(() => {
  const f = reopened([
    { call: wrapped("e", "edit_file", short), output: "errore: old_string non trovata", isError: true },
    { call: direct("v", "write_file", { path: ".env", vault_env: { TOKEN: "STAGING" } }), output: "scritto: .env · Vault: TOKEN (valori nascosti)" },
  ]);
  try {
    assert.doesNotMatch(f.view(), /const a = [12]|\[ (?:modificato|scritto|creato) \]/);
    assert.deepEqual(fileEntries(f.review).map(entry => entry.target), [".env"]);
  } finally { f.close(); }
}));

test("changes made through execute are listed among the files of a reopened session", () => inItalian(() => {
  const f = reopened([{ call: wrapped("e", "edit_file", short), output: "modificato: src/a.ts" }, { call: wrapped("r", "read_file", { path: "c.ts" }), output: "x" }]);
  try {
    assert.deepEqual(fileEntries(f.review).map(entry => entry.target), ["src/a.ts"]);
    assert.equal(f.review.toolEntry("e")?.change?.before, short.old_string);
    assert.equal(f.review.toolEntry("r")?.tool, "execute");
  } finally { f.close(); }
}));

test("changed lines stay inside the window at any width", () => inItalian(() => {
  for (const columns of [30, 50, 80, 140]) {
    const wide = { path: "src/una/cartella/molto/lunga/file.ts", old_string: "a\n", new_string: "parola ".repeat(40) + "\n" };
    const f = reopened([{ call: wrapped("e", "edit_file", wide), output: "modificato: " + wide.path }], columns);
    try { for (const row of f.view().split("\n")) assert.ok(terminalWidth(row) <= columns, `${columns}: ${row}`); }
    finally { f.close(); }
  }
}));

test("in a long session the older changes keep their first rows and point to the file list", () => inItalian(() => {
  const f = reopened(Array.from({ length: 62 }, (_, index) => ({ call: wrapped("e" + index, "edit_file", { ...long, path: `f${index}.ts` }), output: `modificato: f${index}.ts` })));
  try {
    const { log } = f.input as unknown as { log: readonly string[] }, rows = log.map(row => plainText(row).trimEnd());
    const block = (name: string): string => { const from = rows.findIndex(row => row.includes(name)); return rows.slice(from, from + 12).join("\n"); };
    assert.match(block(" f1.ts"), /const b0 = 0[\s\S]*▸ altre 6 righe · Ctrl\+O/);
    assert.doesNotMatch(block(" f1.ts").split(" f2.ts")[0]!, /const b8/);
    assert.match(block(" f2.ts"), /const b8 = 8/, "the latest sixty are complete");
    assert.equal(fileEntries(f.review).length, 62);
  } finally { f.close(); }
}));

test("a huge change stops at a hundred rows and says how many are left", () => inItalian(() => {
  const content = Array.from({ length: 400 }, (_, index) => "riga " + index).join("\n");
  const diff = fileChangeDiff({ name: "write_file", input: { path: "x.txt", content } }, "", "scritto: x.txt", theme, 100)!;
  const rows = fileChangeRows(diff, theme, 100);
  assert.equal(rows.visible.length + rows.hidden.length, 101);
  assert.match(plainText(rows.hidden.at(-1)!), /altre 300 righe/);
  assert.match(plainText(rows.summary), /altre 396 righe/);
  assert.match(plainText(rows.header), /creato/);
}));
