import { test } from "node:test";
import assert from "node:assert/strict";
import { BottomInput } from "../src/tui/bottom-input.js";
import { makeSink } from "../src/tui/repl.js";
import type { TuiTheme } from "../src/tui/branding.js";
import { plainText } from "../src/tui/terminal-text.js";
const theme = new Proxy({}, { get: () => (s: string) => s }) as TuiTheme;

test("detach action belongs below its command, disappears with the process and never enters saved transcript", () => {
  let tasks = [{ id: "shl-test", command: "echo first\necho second" }];
  const input = new BottomInput({ promptText: () => ">", footerLines: () => [], hint: () => "", completion: () => null,
    onSubmit: async () => {}, onQuit: () => {}, foregroundProcesses: () => tasks, runningHint: () => "Ctrl+B sfondo" });
  const probe = input as unknown as { active: boolean; render(): void; renderedLog(): void; commandActionEntries(): readonly { text: string }[];
    log: string[]; layout(): { lines: string[] } };
  probe.active = true; probe.render = () => {};
  const sink = makeSink(theme, () => 100, process.cwd(), {}, input);
  try {
    sink({ type: "tool_call", call: { type: "tool_call", id: "call", name: "bash", input: { command: tasks[0]!.command } } });
    input.write("unrelated next block\n");
    probe.renderedLog();
    const entries = probe.commandActionEntries().map(entry => plainText(entry.text));
    const action = entries.findIndex(text => /Ctrl\+B/.test(text));
    assert.ok(action > 0);
    assert.match(entries[action - 1]!, /echo second/);
    assert.equal(entries[action + 1], "unrelated next block");
    assert.ok(!probe.log.some(text => text.includes("talos-command-background:")));
    assert.ok(!probe.layout().lines.some(text => /move to background|sposta in background/.test(text)));
    tasks = []; assert.ok(!probe.commandActionEntries().some(entry => /Ctrl\+B/.test(plainText(entry.text))));
    tasks = [{ id: "shl-test", command: "echo first\necho second" }];
    sink({ type: "tool_result", result: { type: "tool_result", callId: "call", output: "done" } });
    assert.ok(!probe.commandActionEntries().some(entry => /Ctrl\+B/.test(plainText(entry.text))));
  } finally { sink.close(); input.setStatus(null); probe.active = false; }
});

test("running commands expose complete expandable source and explicit Escape hint next to their actions", () => {
  const command = Array.from({ length: 20 }, (_, i) => `echo hidden-source-${i + 1}`).join("\n");
  const input = new BottomInput({ promptText: () => ">", footerLines: () => [], hint: () => "", completion: () => null,
    onSubmit: async () => {}, onQuit: () => {}, foregroundProcesses: () => [{ id: "shell", command }] });
  const probe = input as unknown as { active: boolean; render(): void; renderedLog(): void;
    commandActionEntries(columns: number): readonly { text: string }[]; toggleCommandDetails(id: string): void };
  probe.active = true; probe.render = () => {};
  const sink = makeSink(theme, () => 100, process.cwd(), {}, input);
  const text = () => probe.commandActionEntries(100).map(entry => plainText(entry.text)).join("\n");
  try {
    sink({ type: "tool_call", call: { type: "tool_call", id: "running", name: "bash", input: { command } } });
    probe.renderedLog();
    assert.match(text(), /Show details|Mostra dettagli/);
    assert.match(text(), /Esc · (?:interrupt|interrompi)/);
    assert.doesNotMatch(text(), /hidden-source-20/);
    probe.toggleCommandDetails("running");
    assert.match(text(), /hidden-source-20/);
    assert.match(text(), /Hide details|Nascondi dettagli/);
    probe.toggleCommandDetails("running");
    assert.doesNotMatch(text(), /hidden-source-20/);
  } finally { sink.close(); input.setStatus(null); probe.active = false; }
});
