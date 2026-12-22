import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_UI } from "../src/core/config.js";
import type { AgentEvent } from "../src/core/types.js";
import { BottomInput } from "../src/tui/bottom-input.js";
import { makeTheme } from "../src/tui/branding.js";
import { chatButtonPalette } from "../src/tui/link-button.js";
import { luminance } from "../src/tui/pet-landscape.js";
import { reasoningPreview, reasoningRows, reasoningTitle } from "../src/tui/reasoning-transcript.js";
import { makeSink } from "../src/tui/repl.js";
import { resultHeadline } from "../src/tui/result-preview.js";
import type { Rgb } from "../src/tui/rgb.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
import { BUILTIN_THEMES, GOBIDGROUP_DARK, colorRgb } from "../src/tui/theme.js";

const theme = makeTheme(DEFAULT_UI, GOBIDGROUP_DARK);
const ink = (text: string): Rgb => /\x1b\[38;2;(\d+);(\d+);(\d+)m/.exec(text)!.slice(1).map(Number) as unknown as Rgb;
const contrast = (a: Rgb, b: Rgb): number => {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (high + 0.05) / (low + 0.05);
};

function chat() {
  const input = new BottomInput({ promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null, onSubmit: async () => {}, onQuit() {} });
  const p = input as unknown as { active: boolean; alternateScreen: boolean; paintedRows: readonly string[]; cols(): number; rows(): number; render(): void; paint(rows: readonly string[]): void; feed(text: string): void };
  p.active = true; p.alternateScreen = true; p.cols = () => 80; p.rows = () => 40; p.paint = rows => { p.paintedRows = rows; };
  const sink = makeSink(theme, () => 80, process.cwd(), {}, input);
  const view = (): string[] => { p.render(); return p.paintedRows.map(row => plainText(row).trimEnd()); };
  return { input, view, send: (event: unknown) => sink(event as AgentEvent),
    click: (pattern: RegExp) => { const row = view().findIndex(line => pattern.test(line)) + 1; assert.ok(row, String(pattern)); p.feed(`\x1b[<0;6;${row}M\x1b[<0;6;${row}m`); },
    close: () => { sink.close(); input.setStatus(null); p.active = false; } };
}

test("reasoning and detail links stay readable on every built-in theme", () => {
  for (const spec of BUILTIN_THEMES) {
    const own = makeTheme(DEFAULT_UI, spec), background = colorRgb(spec, spec.colors.background)!;
    assert.ok(contrast(ink(own.chat!.thought("x")), background) >= 7, `${spec.name} text`);
    assert.ok(contrast(ink(own.chat!.thoughtTitle("x")), background) >= 4.5, `${spec.name} title`);
    assert.ok(contrast(ink(chatButtonPalette(spec)!.details!), background) >= 4.5, `${spec.name} details`);
  }
});

test("reasoning wraps between words and fits every width", () => {
  const text = "Controllo come la CLI legge gli argomenti prima di scrivere il test";
  for (const width of [24, 40, 90]) {
    const rows = reasoningRows(text, theme, width);
    assert.ok(rows.every(row => terminalWidth(row) < width));
    assert.equal(rows.map(row => plainText(row).replace(/^ ┊ /, "")).join(" "), text);
  }
});

test("the preview follows the text while streaming and shows the beginning when done", () => {
  const rows = reasoningRows("uno\n\ndue\ntre\nquattro\ncinque\nsei", theme, 60);
  const shown = (running: boolean) => { const preview = reasoningPreview(reasoningTitle(theme, 60, running), rows); return [preview.rows.map(row => plainText(row).slice(3)), preview.hidden]; };
  assert.deepEqual(shown(true), [["quattro", "cinque", "sei"], 0]);
  assert.deepEqual(shown(false), [["uno", "due", "tre"], 3]);
  assert.equal(reasoningPreview(reasoningTitle(theme, 60), rows.slice(0, 5)).hidden, 0, "a single hidden row is shown instead");
});

test("silent events do not split the reasoning in two blocks", () => {
  const f = chat();
  try {
    f.send({ type: "turn_start", turn: 1 });
    f.send({ type: "reasoning", delta: "Il flag " });
    f.send({ type: "file_coordination", phase: "presence", path: "", actor: {}, mode: "read", others: [], at: 0 });
    f.send({ type: "session_naming", phase: "end", title: "Flag versione" });
    f.send({ type: "reasoning", delta: "legge la versione." });
    f.send({ type: "text", delta: "Fatto." }); f.send({ type: "done" });
    const view = f.view();
    assert.equal(view.filter(row => /✻ Ragionamento/.test(row)).length, 1);
    assert.ok(view.includes(" ┊ Il flag legge la versione."), view.join("\n"));
  } finally { f.close(); }
});

test("long reasoning opens and closes with a click", () => {
  const f = chat();
  try {
    f.send({ type: "reasoning", delta: Array.from({ length: 9 }, (_, index) => `passo ${index + 1}`).join("\n") });
    f.send({ type: "text", delta: "Fatto." }); f.send({ type: "done" });
    assert.ok(f.view().some(row => row === "   ▸ altre 6 righe"));
    assert.ok(!f.view().join("\n").includes("passo 9"));
    f.click(/▸ altre 6 righe/);
    assert.ok(f.view().includes(" ┊ passo 9"));
    f.click(/▾ chiudi/);
    assert.ok(!f.view().join("\n").includes("passo 9"));
  } finally { f.close(); }
});

test("a failed command previews the error message instead of the first stack row", () => {
  const rows = ["node:internal/modules/cjs/loader:1520", "  throw err;", "Error: Cannot find module 'x'", "    at Module"];
  assert.equal(resultHeadline(rows, true), rows[2]);
  assert.equal(resultHeadline(rows, false), rows[0]);
  assert.equal(resultHeadline(["exit 1"], true), "exit 1");
  assert.equal(resultHeadline([], true), "");
});

test("a single saved memory shows only its card, without a repeated header and row", () => {
  const f = chat();
  try {
    f.send({ type: "tool_call", call: { type: "tool_call", id: "m", name: "memory_save", input: { name: "nota", title: "Nota utile", description: "d", type: "project", body: "corpo" } } });
    f.send({ type: "tool_result", result: { type: "tool_result", callId: "m", output: "memoria creata: /tmp/nota.md" } });
    f.send({ type: "text", delta: "Fatto." }); f.send({ type: "done" });
    const view = f.view(), text = view.join("\n");
    assert.equal(view.filter(row => /Memoria salvata/.test(row)).length, 1, text);
    assert.doesNotMatch(text, /Memorie ·|\/tmp\/nota/);
    const last = view.findLastIndex(row => row.startsWith(" ▎"));
    assert.equal(view[last + 1], "", "a blank row separates the card from the answer");
  } finally { f.close(); }
});
