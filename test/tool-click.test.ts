import { test } from "node:test";
import assert from "node:assert/strict";
import { BottomInput } from "../src/tui/bottom-input.js";
import { makeSink } from "../src/tui/repl.js";
import { ReviewStore } from "../src/tui/review-store.js";
import { replaySession } from "../src/tui/session-replay.js";
import type { Session } from "../src/core/session.js";
import type { Message } from "../src/core/types.js";
import type { AgentEvent } from "../src/core/types.js";
import { makeTheme, renderAssistantSegment, type TuiTheme } from "../src/tui/branding.js";
import { DEFAULT_UI } from "../src/core/config.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";
import { getLanguage, setLanguage } from "../src/tui/i18n.js";
import { plainText } from "../src/tui/terminal-text.js";

const theme = new Proxy({}, { get: () => (s: string) => s }) as TuiTheme;
function fixture(level: "medium" | "high" = "medium") {
  const review = new ReviewStore(); review.begin("test");
  const input = new BottomInput({ review, promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null,
    onSubmit: async () => { throw new Error("click must not submit"); }, onQuit: () => {}, verbosity: () => level });
  const p = input as unknown as { active: boolean; alternateScreen: boolean; buffer: string; cursor: number; paintedRows: readonly string[];
    paintedColumns: number; paintedHeight: number; cols(): number; rows(): number; render(): void;
    paint(rows: readonly string[], width: number, height: number): void; feed(text: string): void; };
  p.active = true; p.alternateScreen = true; p.cols = () => 80; p.rows = () => 28;
  p.buffer = "bozza intatta"; p.cursor = 4;
  p.paint = (rows, width, height) => { p.paintedRows = rows; p.paintedColumns = width; p.paintedHeight = height; };
  const sink = makeSink(theme, () => p.cols(), process.cwd(), {}, input);
  const send = (event: AgentEvent) => { review.record(event); sink(event); };
  const command = (id: string) => {
    send({ type: "tool_call", call: { type: "tool_call", id, name: "bash", input: { command: `echo ${id}` } } });
    send({ type: "tool_result", result: { type: "tool_result", callId: id, output: "first\nsecond\nHIDDEN-LAST" } });
    input.setStatus(null);
  };
  const click = (pattern: RegExp) => {
    p.render();
    const row = p.paintedRows.findIndex(line => pattern.test(plainText(line)));
    assert.ok(row >= 0, `missing ${pattern}: ${p.paintedRows.map(plainText).join("\n")}`);
    p.feed(`\x1b[<0;8;${row + 1}M\x1b[<0;8;${row + 1}m`);
  };
  return { input, p, command, click, review, send };
}

test("a tool click toggles full input/output inline and leaves the draft intact", () => {
  const f = fixture();
  try {
    f.command("one"); f.p.render();
    assert.doesNotMatch(f.p.paintedRows.map(plainText).join("\n"), /HIDDEN-LAST/);
    f.click(/Bash/);
    assert.match(f.p.paintedRows.map(plainText).join("\n"), /HIDDEN-LAST/);
    assert.equal(f.p.buffer, "bozza intatta"); assert.equal(f.p.cursor, 4);
    f.p.cols = () => 50; f.p.render();
    assert.match(f.p.paintedRows.map(plainText).join("\n"), /HIDDEN-LAST/);
    f.click(/▾ chiudi/);
    assert.doesNotMatch(f.p.paintedRows.map(plainText).join("\n"), /HIDDEN-LAST/);
  } finally { f.input.setStatus(null); f.p.active = false; }
});

test("show details lights up on hover and toggles the tool on click", () => {
  const f = fixture();
  const probe = f.p as typeof f.p & { linkButtons: readonly { row: number; start: number; end: number; href: string }[] };
  try {
    f.command("one"); f.p.render();
    const button = probe.linkButtons.find(link => link.href === "talos-details:toggle");
    assert.ok(button, "show details is a hoverable button");
    assert.doesNotMatch(f.p.paintedRows[button!.row - 1]!, /\x1b\[4m\x1b\[1m\x1b\[38;2;235;237;242m/);
    f.p.feed(`\x1b[<35;${button!.start + 1};${button!.row}M`);
    assert.match(f.p.paintedRows[button!.row - 1]!, /\x1b\[4m\x1b\[1m\x1b\[38;2;235;237;242m/);
    f.p.feed(`\x1b[<35;1;1M`);
    assert.doesNotMatch(f.p.paintedRows[button!.row - 1]!, /\x1b\[4m\x1b\[1m\x1b\[38;2;235;237;242m/);
    f.p.feed(`\x1b[<0;${button!.start + 1};${button!.row}M\x1b[<0;${button!.start + 1};${button!.row}m`);
    assert.match(f.p.paintedRows.map(plainText).join("\n"), /HIDDEN-LAST/);
    assert.equal(f.p.buffer, "bozza intatta");
  } finally { f.input.setStatus(null); f.p.active = false; }
});

test("a grouped activity opens and closes by clicking its header", () => {
  const f = fixture();
  try {
    f.command("one"); f.command("two"); f.p.render();
    assert.match(f.p.paintedRows.map(plainText).join("\n"), /2 operazioni/);
    assert.doesNotMatch(f.p.paintedRows.map(plainText).join("\n"), /│ Bash echo/);
    f.click(/2 operazioni/);
    assert.match(f.p.paintedRows.map(plainText).join("\n"), /│ Bash echo/);
    f.click(/2 operazioni/);
    assert.doesNotMatch(f.p.paintedRows.map(plainText).join("\n"), /│ Bash echo/);
    assert.equal(f.p.buffer, "bozza intatta");
  } finally { f.input.setStatus(null); f.p.active = false; }
});

test("idle maintenance preserves the draft and owns the abort signal", async () => {
  const f = fixture();
  const p = f.p as typeof f.p & { lastInteractionAt: number };
  p.lastInteractionAt = 0;
  try {
    await f.input.runMaintenance(async signal => {
      assert.equal(signal.aborted, false);
      assert.equal(f.input.canIdleCompact(), false);
    });
    assert.equal(f.p.buffer, "bozza intatta"); assert.equal(f.p.cursor, 4);
    assert.equal(f.input.canIdleCompact(), true);
  } finally { f.p.active = false; }
});


test("restored tool blocks retain clickable details after a terminal resize", () => {
  const f = fixture();
  const messages: Message[] = [
    { role: "assistant", content: [{ type: "tool_call", id: "restored", name: "bash", input: { command: "echo restored" } }] },
    { role: "tool", content: [{ type: "tool_result", callId: "restored", output: "first\nsecond\nRESTORED-DETAIL" }] },
  ];
  const session = { nodeChain: () => messages.map((message, i) => ({ id: String(i), message })) } as unknown as Session;
  try {
    f.review.reset(messages);
    replaySession(session, f.input, theme, 80);
    f.click(/Bash/);
    assert.match(f.p.paintedRows.map(plainText).join("\n"), /RESTORED-DETAIL/);
    f.p.cols = () => 50; f.p.render();
    assert.match(f.p.paintedRows.map(plainText).join("\n"), /RESTORED-DETAIL/);
    f.click(/▾ chiudi/);
    assert.doesNotMatch(f.p.paintedRows.map(plainText).join("\n"), /RESTORED-DETAIL/);
  } finally { f.input.setStatus(null); f.p.active = false; }
});


test("parallel results open the clicked tool's details without borrowing a neighbour's output", () => {
  const f = fixture();
  try {
    for (const id of ["one", "two"]) f.send({ type: "tool_call", call: { type: "tool_call", id, name: "bash", input: { command: `echo ${id}` } } });
    for (const id of ["two", "one"]) f.send({ type: "tool_result", result: { type: "tool_result", callId: id, output: `first\nsecond\nPRIVATE-${id}` } });
    f.input.setStatus(null); f.click(/2 operazioni/); f.click(/Bash.*echo two/);
    const view = f.p.paintedRows.map(plainText).join("\n");
    assert.match(view, /PRIVATE-two/); assert.doesNotMatch(view, /PRIVATE-one/);
  } finally { f.input.setStatus(null); f.p.active = false; }
});


test("compact activity has one quiet details footer and no repeated lime buttons", () => {
  const f = fixture();
  try {
    f.command("one"); f.command("two"); f.p.render();
    let view = f.p.paintedRows.map(plainText).join("\n");
    assert.match(view, /2 operazioni/);
    assert.equal((view.match(/▸ (?:dettagli|altre \d+ righe)/g) ?? []).length, 1);
    assert.doesNotMatch(view, /\[ Show (?:more|less) \]/);
    f.click(/▸ (?:dettagli|altre \d+ righe)/);
    view = f.p.paintedRows.map(plainText).join("\n");
    assert.match(view, /Bash.*echo one/);
    f.click(/Bash.*echo one/);
    view = f.p.paintedRows.map(plainText).join("\n");
    assert.match(view, /▾ chiudi/);
    assert.doesNotMatch(view, /│.*(?:Input|Output)/); assert.match(view, /│.*first/);
    f.click(/2 operazioni/);
    assert.doesNotMatch(f.p.paintedRows.map(plainText).join("\n"), /HIDDEN-LAST|│ Bash echo/);
  } finally { f.input.setStatus(null); f.p.active = false; }
});


test("working status shows the current activity with elapsed time and the interrupt hint", () => {
  const language = getLanguage(); setLanguage("en");
  const f = fixture();
  const probe = f.p as typeof f.p & { startedAt: number; layout(): { lines: string[] } };
  try {
    f.p.cols = () => 120;
    probe.startedAt = Date.now() - 33_000;
    f.input.setStatus("Reading internal metadata");
    const text = plainText(probe.layout().lines.join("\n"));
    assert.match(text, /• Reading internal metadata\s+\(33s · esc to interrupt\)/);
    assert.equal(f.p.buffer, "bozza intatta");
  } finally { f.input.setStatus(null); f.p.active = false; setLanguage(language); }
});


test("Back to bottom button and Escape restore the tail without aborting the active run or changing the draft", () => {
  const f = fixture();
  const probe = f.p as typeof f.p & { scrollOffset: number; running: boolean; runAbort: AbortController;
    lastLayout: { backToBottom?: { row: number; start: number; end: number } }; liveStartRow: number; backHovered: boolean; feed(text: string, flush?: boolean): void };
  const controller = new AbortController();
  try {
    f.input.write(Array.from({ length: 100 }, (_, i) => `MESSAGE-${i}`).join("\n"));
    probe.running = true; probe.runAbort = controller; probe.scrollOffset = 25; probe.render();
    assert.match(probe.paintedRows.map(plainText).join("\n"), /Torna in fondo|Back to bottom/);
    probe.feed("\x1b", true);
    assert.equal(probe.scrollOffset, 0); assert.equal(controller.signal.aborted, false);
    probe.scrollOffset = 25; probe.render();
    const button = probe.lastLayout.backToBottom!;
    assert.ok(button);
    probe.feed(`\x1b[<35;${button.start};${probe.liveStartRow + button.row}M`);
    assert.equal(probe.backHovered, true);
    probe.feed("\x1b[<35;1;1M");
    assert.equal(probe.backHovered, false);
    probe.feed(`\x1b[<0;${button.start};${probe.liveStartRow + button.row}M`);
    assert.equal(probe.scrollOffset, 0); assert.equal(controller.signal.aborted, false);
    assert.equal(probe.buffer, "bozza intatta");
    assert.doesNotMatch(probe.paintedRows.map(plainText).join("\n"), /Torna in fondo|Back to bottom/);
  } finally { f.input.setStatus(null); probe.running = false; probe.active = false; }
});

test("read and search activity changes from Exploring to Explored without showing raw discovery JSON", () => {
  const language = getLanguage(); setLanguage("en");
  const f = fixture();
  try {
    f.send({ type: "tool_call", call: { type: "tool_call", id: "search", name: "grep", input: { pattern: "focus|1004", path: "src/tui" } } });
    assert.match(f.p.paintedRows.map(plainText).join("\n"), /Exploring/);
    assert.match(f.p.paintedRows.map(plainText).join("\n"), /Searches “focus\|1004” in tui/);
    f.send({ type: "tool_result", result: { type: "tool_result", callId: "search", output: "line 12: focus" } });
    f.input.setStatus(null);
    assert.match(f.p.paintedRows.map(plainText).join("\n"), /Searches/);
    assert.doesNotMatch(f.p.paintedRows.map(plainText).join("\n"), /Exploring/);
  } finally { f.input.setStatus(null); f.p.active = false; setLanguage(language); }
});


test("discovery is a centered notice without contracts and fetch summaries omit JSON", () => {
  const f = fixture("high");
  try {
    f.send({ type: "tool_call", call: { type: "tool_call", id: "resolve", name: "resolve", input: { capabilities: ["process.run"] } } });
    f.send({ type: "tool_result", result: { type: "tool_result", callId: "resolve", output: '{"contracts":[{"inputSchema":"PRIVATE-SCHEMA"}]}' } });
    f.input.setStatus(null); f.p.render();
    const notice = f.p.paintedRows.map(plainText).find(line => /Prepara gli strumenti|Getting the tools ready/.test(line));
    assert.ok(notice, "discovery notice is shown");
    assert.match(notice!, /comandi|commands/);
    assert.doesNotMatch(notice!, /process\.run/);
    assert.ok(notice!.length - notice!.trimStart().length > 10, "notice is centered");
    assert.doesNotMatch(f.p.paintedRows.map(plainText).join("\n"), /PRIVATE-SCHEMA|▸ dettagli/);
    for (const id of ["google", "bing"]) f.send({ type: "tool_call", call: { type: "tool_call", id, name: "web_fetch", input: { url: `https://${id}.com/search?q=test`, max_chars: 18000 } } });
    for (const id of ["bing", "google"]) f.send({ type: "tool_result", result: { type: "tool_result", callId: id, output: `result-${id}` } });
    f.input.setStatus(null); f.p.render();
    const view = f.p.paintedRows.map(plainText).join("\n");
    assert.equal((view.match(/(?:Apre la pagina|Opens the page) google.com\/search/g) ?? []).length, 1);
    assert.equal((view.match(/(?:Apre la pagina|Opens the page) bing.com\/search/g) ?? []).length, 1);
    assert.doesNotMatch(view, /max_chars|PRIVATE-SCHEMA/);
  } finally { f.input.setStatus(null); f.p.active = false; }
});

test("model completions group with fetches and show the model and site instead of JSON", () => {
  const f = fixture();
  try {
    const prompt = "Pagina: https://example.org/docs/update\n\n<pagina>\nPRIVATE-PAGE\n</pagina>\n\nRichiesta: Come aggiorna?";
    f.send({ type: "tool_call", call: { type: "tool_call", id: "fetch", name: "web_fetch", input: { url: "https://example.org/docs/update", prompt: "Come aggiorna?" } } });
    for (const id of ["model-a", "model-b"]) f.send({ type: "tool_call", call: { type: "tool_call", id, name: "model_complete", input: { prompt, model: "haiku" } } });
    for (const id of ["model-a", "model-b"]) f.send({ type: "tool_result", result: { type: "tool_result", callId: id,
      output: JSON.stringify({ isAnswered: true, text: "Risposta " + id, model: "claude-code/claude-haiku-5-5", usage: { input_tokens: 10, output_tokens: 2 } }) } });
    f.send({ type: "tool_result", result: { type: "tool_result", callId: "fetch", output: "Risposta model-a" } });
    f.input.setStatus(null); f.p.render();
    const view = f.p.paintedRows.map(plainText).join("\n");
    assert.equal((view.match(/claude-code\/claude-haiku-5-5 · example\.org\/docs\/update/g) ?? []).length, 2);
    assert.match(view, /▸ 3 comandi/);
    assert.doesNotMatch(view, /model_complete|isAnswered|\{"prompt"|PRIVATE-PAGE/);
  } finally { f.input.setStatus(null); f.p.active = false; }
});


test("a permission overlay paints immediately after focus-out and during a paused resize", () => {
  const f = fixture();
  const p = f.p as typeof f.p & { paused: boolean; terminalFocused: boolean; resizeTimer?: ReturnType<typeof setTimeout> };
  try {
    p.render();
    p.terminalFocused = false;
    p.paused = true;
    p.resizeTimer = setTimeout(() => {}, 1000);
    f.input.setOverlay(["ALLOW COMMAND", "Yes, run it", "No, cancel"]);
    assert.equal(p.terminalFocused, true);
    assert.equal(p.resizeTimer, undefined);
    assert.match(p.paintedRows.map(plainText).join("\n"), /ALLOW COMMAND.*\nYes, run it/);
    assert.equal(p.buffer, "bozza intatta");
    p.terminalFocused = false;
    f.input.redraw();
    assert.equal(p.terminalFocused, true);
    assert.match(p.paintedRows.map(plainText).join("\n"), /No, cancel/);
  } finally { if (p.resizeTimer) clearTimeout(p.resizeTimer); p.active = false; }
});


test("Tab queues a draft during work without aborting, while showing the queue hint", () => {
  const f = fixture();
  const p = f.p as typeof f.p & { running: boolean; runAbort: AbortController; queue: { items(): readonly { text: string }[] } };
  const abort = new AbortController();
  try {
    p.running = true; p.runAbort = abort; p.render();
    assert.match(p.paintedRows.map(plainText).join("\n"), /Tab.*(?:coda|queue)/);
    p.feed("\t");
    assert.equal(p.queue.items()[0]?.text, "bozza intatta");
    assert.equal(p.buffer, "");
    assert.equal(abort.signal.aborted, false);
    assert.equal(p.running, true);
  } finally { p.active = false; p.running = false; f.input.setStatus(null); }
});


test("scroll footer explains Enter/Escape and empty Enter restores the latest messages without stopping work", () => {
  const f = fixture();
  const p = f.p as typeof f.p & { scrollOffset: number; running: boolean; runAbort: AbortController };
  const abort = new AbortController();
  try {
    f.input.write(Array.from({ length: 80 }, (_, i) => `LINE-${i}`).join("\n"));
    p.buffer = ""; p.cursor = 0; p.running = true; p.runAbort = abort; p.scrollOffset = 15; p.render();
    assert.match(p.paintedRows.map(plainText).join("\n"), /invio\/esc|enter\/esc/);
    p.feed("\r");
    assert.equal(p.scrollOffset, 0);
    assert.equal(p.running, true); assert.equal(abort.signal.aborted, false);
    assert.doesNotMatch(p.paintedRows.map(plainText).join("\n"), /precedenti disponibili|Earlier messages available/);
  } finally { p.active = false; p.running = false; f.input.setStatus(null); }
});


test("new activity is shown only for content arriving while scrolled and clears at the bottom", () => {
  const f = fixture();
  const p = f.p as typeof f.p & { scrollOffset: number; feed(text: string, flush?: boolean): void };
  try {
    f.input.write(Array.from({ length: 80 }, (_, i) => `OLD-${i}`).join("\n"));
    p.scrollOffset = 15; p.render();
    assert.doesNotMatch(p.paintedRows.map(plainText).join("\n"), /nuovi messaggi|new messages/);
    f.input.write("A new assistant message arrived");
    assert.match(p.paintedRows.map(plainText).join("\n"), /1.*(?:nuovi messaggi|new messages).*Ctrl\+End/);
    f.input.write("Another new message");
    assert.match(p.paintedRows.map(plainText).join("\n"), /2.*(?:nuovi messaggi|new messages)/);
    assert.ok(p.scrollOffset > 0);
    p.feed("\x1b[1;5F");
    assert.equal(p.scrollOffset, 0);
    p.scrollOffset = 15; p.render();
    assert.doesNotMatch(p.paintedRows.map(plainText).join("\n"), /nuovi messaggi|new messages/);
  } finally { p.active = false; f.input.setStatus(null); }
});

test("chat and tool results remain live while the terminal has no keyboard focus", () => {
  const f = fixture();
  try {
    f.p.feed("\x1b[O");
    f.input.write("BACKGROUND-UPDATE\n");
    assert.match(f.p.paintedRows.map(plainText).join("\n"), /BACKGROUND-UPDATE/);
    f.command("background-tool");
    assert.match(f.p.paintedRows.map(plainText).join("\n"), /first/);
    assert.equal(f.p.buffer, "bozza intatta");
  } finally { f.input.setStatus(null); f.p.active = false; }
});

test("clicking copy sends the original code to the clipboard and keeps the draft", async () => {
  const f = fixture();
  const probe = f.p as unknown as { linkButtons: readonly { row: number; start: number; href: string }[]; h: { copySelection?: (text: string) => Promise<boolean> } };
  const copied: string[] = [];
  probe.h.copySelection = async text => { copied.push(text); return true; };
  try {
    f.input.write(renderAssistantSegment("```sh\nnpm test &&\n  npm run build\n```", makeTheme(DEFAULT_UI, GOBIDGROUP_DARK), 80));
    f.p.render();
    const button = probe.linkButtons.find(link => link.href.startsWith("talos-copy:"))!;
    assert.ok(button, "the code block has a copy button");
    f.p.feed(`\x1b[<0;${button.start + 1};${button.row}M\x1b[<0;${button.start + 1};${button.row}m`);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(copied, ["npm test &&\n  npm run build"]);
    assert.equal(f.p.buffer, "bozza intatta");
  } finally { f.input.setStatus(null); f.p.active = false; }
});

test("a turn that changes files ends with one summary, a turn without changes does not", () => {
  const f = fixture();
  const view = () => f.p.paintedRows.map(plainText).join("\n");
  try {
    f.send({ type: "turn_start" } as AgentEvent);
    f.command("one");
    f.send({ type: "done" } as AgentEvent);
    f.input.setStatus(null); f.p.render();
    assert.doesNotMatch(view(), /file modificat/);
    f.send({ type: "turn_start" } as AgentEvent);
    f.send({ type: "tool_call", call: { type: "tool_call", id: "edit", name: "edit_file", input: { path: "a.ts", old_string: "uno", new_string: "due" } } });
    f.send({ type: "tool_result", result: { type: "tool_result", callId: "edit", output: "modificato: a.ts" } });
    f.send({ type: "done" } as AgentEvent);
    f.input.setStatus(null); f.p.render();
    assert.match(view(), /✓ 1 file modificato {2}\+1 −1 · \d+s {2}\[ Rivedi \]/);
  } finally { f.input.setStatus(null); f.p.active = false; }
});
