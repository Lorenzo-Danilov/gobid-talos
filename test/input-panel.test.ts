import { test } from "node:test";
import assert from "node:assert/strict";
import { renderInputPanel } from "../src/tui/input-panel.js";
import { BottomInput } from "../src/tui/bottom-input.js";
import { terminalWidth } from "../src/tui/terminal-text.js";
import { stdout } from "node:process";
import { plainText } from "../src/tui/terminal-text.js";

test("input panels fill the viewport, separate the footer and keep the caret in view", () => {
  for (const columns of [20, 80, 150]) for (const rows of [8, 16, 40]) {
    const frame = renderInputPanel({ title: "Rename chat", label: "Chat name", length: 12, maxLength: 120,
      columns, rows, input: Array.from({ length: 20 }, (_, index) => `line ${index}`), cursorRow: 19, cursorCol: 4 });
    assert.equal(frame.lines.length, rows);
    assert.ok(frame.lines.every(line => terminalWidth(line) < columns));
    assert.match(frame.lines[1]!, /─/);
    assert.match(frame.lines[rows - 3]!, /─/);
    assert.match(frame.lines.join("\n"), /line 19/);
    assert.ok(frame.cursorRow > 0 && frame.cursorRow <= rows - 3);
  }
});

test("panel input keeps overlong names editable and restores the chat draft on save or cancel", async () => {
  let submitted = 0;
  const input = new BottomInput({ promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null,
    onSubmit: async () => { submitted++; }, onQuit: () => {} });
  const probe = input as unknown as { active: boolean; buffer: string; cursor: number; histIdx: number;
    modal: { error?: string } | null; render(): void; feed(text: string, flush?: boolean): void };
  probe.active = true; probe.render = () => {};
  probe.buffer = "bozza privata"; probe.cursor = 5; probe.histIdx = -1;
  const pending = input.promptInput("Chat name", { panelTitle: "Rename chat", initialValue: "Existing", maxLength: 120 });
  assert.equal(probe.buffer, "Existing");
  probe.buffer = "a".repeat(121); probe.cursor = 121;
  probe.feed("\r");
  assert.ok(probe.modal?.error);
  probe.buffer = "New title"; probe.cursor = 9; probe.feed("\r");
  assert.equal(await pending, "New title");
  assert.equal(probe.buffer, "bozza privata"); assert.equal(probe.cursor, 5);
  const cancelled = input.promptInput("Chat name", { panelTitle: "Rename chat" });
  probe.feed("\x1b", true);
  assert.equal(await cancelled, null);
  assert.equal(probe.buffer, "bozza privata"); assert.equal(submitted, 0);
  const controller = new AbortController();
  const aborted = input.promptInput("Passphrase", { panelTitle: "SSH", secret: true, signal: controller.signal });
  controller.abort(); assert.equal(await aborted, null);
  assert.equal(probe.buffer, "bozza privata"); assert.equal(probe.modal, null);
});

test("credential panels mask the displayed value while submitting the original input", async t => {
  const original = stdout.write; stdout.write = (() => true) as typeof stdout.write;
  const input = new BottomInput({ promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null,
    onSubmit: async () => {}, onQuit: () => {} });
  const probe = input as unknown as { active: boolean; cols(): number; rows(): number; paintedRows: readonly string[]; feed(text: string): void };
  probe.active = true; probe.cols = () => 80; probe.rows = () => 24;
  t.after(() => { input.requestQuit(); stdout.write = original; });
  const pending = input.promptInput("API key", { panelTitle: "Provider", secret: true, initialValue: "fixture-api-key" });
  const display = plainText(probe.paintedRows.join("\n"));
  assert.doesNotMatch(display, /fixture-api-key/); assert.match(display, /•/);
  probe.feed("\r"); assert.equal(await pending, "fixture-api-key");
});

test("setup placeholders look like composer text but never become submitted values", async t => {
  const original = stdout.write; stdout.write = (() => true) as typeof stdout.write;
  const input = new BottomInput({ promptText: () => "› ", footerLines: () => [], hint: () => "", completion: () => null,
    composerStyle: text => `\x1b[48;2;40;42;54m${text}\x1b[0m`, onSubmit: async () => {}, onQuit: () => {} });
  const probe = input as unknown as { active: boolean; buffer: string; cols(): number; rows(): number; paintedRows: readonly string[]; feed(text: string): void };
  probe.active = true; probe.cols = () => 80; probe.rows = () => 24;
  t.after(() => { input.requestQuit(); stdout.write = original; });
  for (const secret of [false, true]) {
    const pending = input.promptInput("Server name", { panelTitle: "MCP", placeholder: "e.g. github", hint: "Name shown in your server list", secret });
    const frame = plainText(probe.paintedRows.join("\n"));
    assert.match(frame, /e\.g\. github/); assert.match(frame, /Name shown/);
    assert.equal(probe.buffer, "");
    probe.feed("\r"); assert.equal(await pending, "");
    const typed = input.promptInput("Server name", { panelTitle: "MCP", placeholder: "e.g. github", secret });
    probe.feed("my-server");
    assert.doesNotMatch(plainText(probe.paintedRows.join("\n")), /e\.g\. github/);
    if (secret) assert.doesNotMatch(plainText(probe.paintedRows.join("\n")), /my-server/);
    probe.feed("\r"); assert.equal(await typed, "my-server");
  }
});

test("setup field hints and padding fit narrow terminals without moving the caret into the footer", () => {
  for (const columns of [16, 40, 120]) for (const rows of [8, 16, 30]) {
    const frame = renderInputPanel({ title: "MCP", label: "Name", hint: "Choose a name for the server in your list", padded: true,
      length: 0, columns, rows, input: ["› github"], cursorRow: 0, cursorCol: 3 });
    assert.equal(frame.lines.length, rows);
    assert.ok(frame.lines.every(line => terminalWidth(line) < columns));
    assert.ok(frame.cursorRow <= rows - 3);
  }
});
