import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_UI } from "../src/core/config.js";
import type { AgentEvent, ToolCallPart } from "../src/core/types.js";
import { BottomInput } from "../src/tui/bottom-input.js";
import { makeTheme } from "../src/tui/branding.js";
import { commandPurposes } from "../src/tui/command-purpose.js";
import { entryOutput, entryTaskId } from "../src/tui/entry-facts.js";
import { getLanguage, setLanguage } from "../src/tui/i18n.js";
import { MeasuredRows } from "../src/tui/measured-rows.js";
import { makeSink } from "../src/tui/repl.js";
import { ReviewStore, type ReviewEntry } from "../src/tui/review-store.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";

const theme = makeTheme(DEFAULT_UI, GOBIDGROUP_DARK);

interface Probe {
  active: boolean; alternateScreen: boolean; paintedRows: readonly string[];
  renderCoalescer: { enabled: boolean };
  cols(): number; rows(): number; render(): void; renderFrame(force: boolean): void; paint(rows: readonly string[]): void;
}

test("a finished operation redraws the chat once, not once per changed row", () => {
  const review = new ReviewStore();
  const input = new BottomInput({ review, promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null, onSubmit: async () => {}, onQuit: () => {}, verbosity: () => "low" });
  const p = input as unknown as Probe, frame = p.renderFrame.bind(input);
  let frames = 0;
  p.active = true; p.alternateScreen = true; p.cols = () => 100; p.rows = () => 40; p.paint = rows => { p.paintedRows = rows; };
  p.renderFrame = force => { frames++; frame(force); };
  const sink = makeSink(theme, () => 100, process.cwd(), {}, input);
  const send = (event: AgentEvent): void => { review.record(event); sink(event); };
  try {
    review.begin("prova");
    send({ type: "tool_call", call: { type: "tool_call", id: "a", name: "bash", input: { command: "npm test" } } });
    send({ type: "tool_result", result: { type: "tool_result", callId: "a", output: "uno\ndue\ntre", isError: false } });
    p.render();
    p.renderCoalescer.enabled = true;
    frames = 0;
    for (let index = 0; index < 5; index++) {
      send({ type: "tool_call", call: { type: "tool_call", id: "b" + index, name: "bash", input: { command: "ls " + index } } });
      send({ type: "tool_result", result: { type: "tool_result", callId: "b" + index, output: "uno\ndue\ntre", isError: false } });
    }
    assert.ok(frames <= 5, `${frames} redraws for 5 operations`);
    p.render();
    assert.match(p.paintedRows.map(plainText).join("\n"), /6 comandi|6 commands|ls 4|Elenca/i);
  } finally { p.renderCoalescer.enabled = false; p.active = false; sink.close(); input.setStatus(null); }
});

test("a remembered row follows its text, its age and the width of the window", () => {
  const rows = new MeasuredRows(), bold = "\x1b[1mparola\x1b[0m " + "x".repeat(40);
  assert.equal(terminalWidth(rows.shown(1, bold, false, 20)), 20);
  assert.equal(rows.shown(1, bold, false, 20), rows.shown(1, bold, false, 20));
  assert.equal(terminalWidth(rows.shown(1, bold, false, 30)), 30);
  assert.equal(rows.shown(1, bold, false, undefined), bold);
  assert.doesNotMatch(rows.shown(1, bold, true, undefined), /\x1b\[1m/);
  assert.equal(rows.shown(1, "altro", true, 20), "altro");
});

test("prompts are recognised again when a row changes", () => {
  const rows = new MeasuredRows(), prompt = "\x1b[48;2;1;2;3m › ciao\x1b[0m";
  assert.equal(rows.isPrompt(1, "testo"), false);
  assert.equal(rows.isPrompt(1, prompt), true);
  assert.equal(rows.isPrompt(1, " › senza sfondo"), false);
});

test("remembered rows are dropped when the chat is much shorter than what was kept", () => {
  const rows = new MeasuredRows();
  for (let id = 0; id < 3000; id++) rows.shown(id, "riga " + id, false, 20);
  rows.keepWithin(2500);
  assert.equal(rows.size, 3000);
  rows.keepWithin(10);
  assert.equal(rows.size, 0);
});

test("what is remembered about an operation changes with the language and with its output", () => {
  const language = getLanguage();
  const receipt = "comando in background [shell7]: npm test\nContinua a girare. Limite background: 1800s. Quando termina, leggi l'output con bash_output id=\"shell7\"; interrompilo con process_stop id=\"shell7\".";
  const call: ToolCallPart = { type: "tool_call", id: "a", name: "bash", input: { command: "npm test" } };
  const entry: ReviewEntry = { id: "a", kind: "tool", title: "", tool: "bash", target: "", actor: "Talos", state: "ok", input: call.input, output: receipt };
  try {
    setLanguage("it");
    assert.equal(entryTaskId(entry), "shell7");
    assert.equal(entryTaskId({ ...entry, output: "finito" }), undefined);
    assert.match(entryOutput(call, entry), /^In esecuzione/);
    const italian = commandPurposes("npm test");
    assert.equal(commandPurposes("npm test"), italian);
    setLanguage("en");
    assert.match(entryOutput(call, entry), /^Running/);
    assert.notDeepEqual(commandPurposes("npm test"), italian);
  } finally { setLanguage(language); }
});
