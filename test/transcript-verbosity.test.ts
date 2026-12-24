import { test } from "node:test";
import assert from "node:assert/strict";
import { BottomInput } from "../src/tui/bottom-input.js";
import { makeSink } from "../src/tui/repl.js";
import { ReviewStore } from "../src/tui/review-store.js";
import type { AgentEvent } from "../src/core/types.js";
import type { TuiTheme } from "../src/tui/branding.js";
import { plainText } from "../src/tui/terminal-text.js";
import { activitySummary, nextVerbosity, parseVerbosity, type TranscriptVerbosity } from "../src/tui/transcript-verbosity.js";
import { buildConfig } from "../src/core/config.js";

const theme = new Proxy({}, { get: () => (s: string) => s }) as TuiTheme;

function fixture(level: { value: TranscriptVerbosity }, operationRow?: (state: unknown, label: string, width: number, aged: boolean, button?: string) => string) {
  const review = new ReviewStore(); review.begin("test");
  const input = new BottomInput({ review, promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null,
    onSubmit: async () => {}, onQuit: () => {}, verbosity: () => level.value, ...(operationRow ? { operationRow } : {}) });
  const p = input as unknown as { active: boolean; alternateScreen: boolean; paintedRows: readonly string[]; cols(): number; rows(): number;
    render(): void; paint(rows: readonly string[], width: number, height: number): void; feed(text: string): void };
  p.active = true; p.alternateScreen = true; p.cols = () => 90; p.rows = () => 40;
  p.paint = rows => { p.paintedRows = rows; };
  const sink = makeSink(theme, () => p.cols(), process.cwd(), {}, input);
  const send = (event: AgentEvent) => { review.record(event); sink(event); };
  const call = (id: string, name: string, args: Record<string, unknown>, output = "ok") => {
    send({ type: "tool_call", call: { type: "tool_call", id, name, input: args } });
    send({ type: "tool_result", result: { type: "tool_result", callId: id, output } });
    input.setStatus(null);
  };
  const view = () => { p.render(); return p.paintedRows.map(plainText).join("\n"); };
  const click = (pattern: RegExp) => {
    p.render();
    const row = p.paintedRows.findIndex(line => pattern.test(plainText(line)));
    assert.ok(row >= 0, `missing ${pattern}: ${p.paintedRows.map(plainText).join("\n")}`);
    p.feed(`\x1b[<0;8;${row + 1}M\x1b[<0;8;${row + 1}m`);
  };
  return { input, p, call, view, click };
}

test("low verbosity folds a run of tools into one summary row that a click opens and closes", () => {
  const level = { value: "low" as TranscriptVerbosity };
  const f = fixture(level);
  try {
    for (const id of ["a", "b", "c"]) f.call(id, "bash", { command: `echo RUN-${id}` });
    f.call("r", "read_file", { path: "src/x.ts" });
    let view = f.view();
    assert.match(view, /▸ (Legge|Reads) x\.ts · (altre 3|3 more)/);
    assert.doesNotMatch(view, /RUN-a|RUN-b/);
    f.click(/▸ (Legge|Reads) x\.ts/);
    view = f.view();
    assert.match(view, /▾ (Legge|Reads) x\.ts · (altre 3|3 more)/);
    assert.match(view, /RUN-a/);
    assert.match(view, /RUN-c/);
    f.click(/▾ (Legge|Reads) x\.ts/);
    assert.doesNotMatch(f.view(), /RUN-a/);
    level.value = "medium";
    view = f.view();
    assert.match(view, /RUN-a/);
    assert.doesNotMatch(view, /▸ (Legge|Reads) x\.ts/);
    assert.match(view, /4 (operazioni|operations)/);
    assert.doesNotMatch(view, /RUN-a[\s\S]*▸ (?:dettagli|altre \d+ righe)[\s\S]*RUN-b/);
    level.value = "high";
    view = f.view();
    assert.doesNotMatch(view, /4 (operazioni|operations)/);
    assert.match(view, /RUN-a[\s\S]*▸ (?:dettagli|altre \d+ righe)[\s\S]*RUN-b[\s\S]*▸ (?:dettagli|altre \d+ righe)/);
  } finally { f.input.setStatus(null); f.p.active = false; }
});

test("with operation rows, as in the real terminal, low folds the run and medium keeps one row per command", () => {
  const level = { value: "low" as TranscriptVerbosity };
  const f = fixture(level, (_state, label, _width, _aged, button = "") => "● " + label + (button ? " " + button : ""));
  try {
    for (const id of ["a", "b"]) f.call(id, "bash", { command: `echo OP-${id}` });
    let view = f.view();
    assert.match(view, /▸ 2 (comandi|commands)/);
    assert.doesNotMatch(view, /OP-a/);
    f.click(/▸ 2 (comandi|commands)/);
    assert.match(f.view(), /OP-a[\s\S]*OP-b/);
    level.value = "medium";
    view = f.view();
    assert.match(view, /OP-a[\s\S]*OP-b/);
    assert.doesNotMatch(view, /[+−] 2 (comandi|commands)/);
  } finally { f.input.setStatus(null); f.p.active = false; }
});

test("the summary counts finished work by kind, reports failures and running tools", () => {
  const summary = activitySummary([
    { tool: "bash", input: {}, state: "ok" }, { tool: "execute", input: { mode: "call", tool: "edit_file" }, state: "ok" },
    { tool: "grep", input: {}, state: "error" }, { tool: "bash", input: {}, state: "running" }, { tool: "memory_save", input: {}, state: "ok" },
  ]);
  assert.match(summary.label, /^1 (comando|command), 1 (modifica|edit), 1 (ricerca|search), 1 (operazione|operation)$/);
  assert.equal(summary.failed, 1);
  assert.equal(summary.active, true);
  assert.equal(parseVerbosity("MEDIA"), "medium");
  assert.equal(parseVerbosity("x"), undefined);
  assert.equal(nextVerbosity("high"), "low");
});

test("the level is read from the ui config", () => {
  const config = buildConfig({ cwd: process.cwd(), env: { TALOS_NO_GLOBAL_CONFIG: "1" } });
  assert.equal(config.ui.verbosity, undefined);
});