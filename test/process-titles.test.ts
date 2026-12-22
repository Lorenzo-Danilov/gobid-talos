import { test } from "node:test";
import assert from "node:assert/strict";
import { backgroundManager } from "../src/core/background.js";
import { createToolRegistry } from "../src/core/bootstrap.js";
import type { AgentEvent, ToolCallPart } from "../src/core/types.js";
import { normalizeMcpToolResult, textFromMcpToolResult } from "../src/mcp/protocol.js";
import type { TuiTheme } from "../src/tui/branding.js";
import { setLanguage } from "../src/tui/i18n.js";
import { processOutcome, processRow } from "../src/tui/process-row.js";
import { processCallTitle, processTitle, rememberProcess } from "../src/tui/process-title.js";
import { makeSink } from "../src/tui/repl.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
import { toolArg } from "../src/tui/tool-presentation.js";

const theme = new Proxy({}, { get: () => (text: string) => text }) as TuiTheme;
const call = (id: string, name: string, input: Record<string, unknown>): ToolCallPart => ({ type: "tool_call", id, name, input });
const receipt = (id: string, command: string): string =>
  `comando in background [${id}]: ${command}\nContinua a girare. Limite background: 1800s. Quando termina, leggi l'output con bash_output id="${id}"; interrompilo con process_stop id="${id}".`;

function chat() {
  const lines: string[] = [];
  const sink = makeSink(theme, () => 100, process.cwd(), {}, { write: text => { lines.push(text); }, setStatus: () => {}, logLength: () => lines.length });
  const run = (part: ToolCallPart, output: string, isError = false): void => {
    for (const event of [{ type: "tool_call", call: part },
      { type: "tool_result", result: { type: "tool_result", callId: part.id, output, isError } }] as AgentEvent[]) sink(event);
  };
  return { run, text: () => plainText(lines.join("")), close: () => sink.close() };
}

test("a lost process says what it had to do, never its internal code", () => {
  setLanguage("it");
  const view = chat();
  try {
    view.run(call("start", "bash", { command: "grep -rn queue src", description: "Cerca la coda nel codice", background: true }), receipt("shell9021", "grep -rn queue src"));
    view.run(call("wrapped", "execute", { mode: "call", tool: "bash", args: { command: "npm run typecheck" } }), receipt("shell9022", "npm run typecheck"));
    view.run(call("read-1", "bash_output", { id: "shell9021" }), "task non trovato: shell9021", true);
    view.run(call("read-2", "bash_output", { id: "shell9022" }), "task non trovato: shell9022", true);
    view.run(call("read-3", "bash_output", { id: "shell9023" }), "task non trovato: shell9023", true);
    assert.match(view.text(), /◇ Cerca la coda nel codice {2}· {2}risultato non più disponibile/);
    assert.match(view.text(), /◇ npm run typecheck {2}· {2}risultato non più disponibile/);
    assert.match(view.text(), /◇ Processo in background {2}· {2}risultato non più disponibile/);
    assert.doesNotMatch(view.text(), /shell902|task non trovato/);
  } finally { view.close(); }
});

test("finished processes show outcome, exit code only when it matters and real output lines", () => {
  setLanguage("it");
  assert.deepEqual(processOutcome("shell1 [done · uscita 0] bun test\nLimite background: 1800s\nuno\ndue", false), { text: "Concluso · 2 righe", failed: false, command: "bun test" });
  assert.deepEqual(processOutcome("shell1 [failed · uscita 2] bun test\n(nessun output)", true), { text: "Errore · uscita 2", failed: true, command: "bun test" });
  assert.equal(processOutcome("shell1 [killed] bun test", true).failed, false);
  assert.deepEqual(processOutcome("Limite background non valido", true), { text: "Limite background non valido", failed: true });
  setLanguage("en");
  assert.equal(processOutcome("task non trovato in questa sessione", true).text, "result no longer available");
  setLanguage("it");
});

test("long titles are shortened before the outcome and secrets stay hidden", () => {
  setLanguage("it");
  const secret = "sk-proj-" + "a".repeat(40);
  rememberProcess("shell9031", call("x", "bash", { command: `curl -H ${secret} ` + "lungo ".repeat(60) }));
  assert.doesNotMatch(processTitle("shell9031")!, new RegExp(secret));
  for (const width of [48, 80, 120]) {
    const row = processRow(call("y" + width, "bash_output", { id: "shell9031" }), { output: "shell9031 [failed · uscita 1] curl", isError: true }, theme, width);
    assert.ok(terminalWidth(row) < width);
    assert.match(plainText(row), /Errore · uscita 1$/);
  }
});

test("a code reused after a resume keeps the title of its own call", () => {
  rememberProcess("shell9041", call("old", "bash", { command: "vecchio comando" }), "replay");
  const old = call("stop-old", "process_stop", { id: "shell9041" });
  assert.equal(processCallTitle(old, "replay"), "vecchio comando");
  rememberProcess("shell9041", call("new", "bash", { command: "nuovo comando" }));
  assert.equal(toolArg(old), "vecchio comando");
  assert.equal(toolArg(call("stop-new", "process_stop", { id: "shell9041" })), "nuovo comando");
  assert.equal(processTitle("shell9041", "replay"), "vecchio comando");
});

test("a command already finished is never declared in background, so its result is not lost", async t => {
  const sessionId = "finish-race";
  let attempts = 0;
  const stop = backgroundManager.onFinish(task => {
    if (task.sessionId !== sessionId) return;
    attempts++;
    backgroundManager.requestTaskBackground(task.id);
  });
  t.after(stop);
  const bash = createToolRegistry({}).get("bash")!;
  const result = normalizeMcpToolResult(await bash.handler({ command: "echo risultato-salvo" },
    { cwd: process.cwd(), sessionId, signal: new AbortController().signal, confirm: async () => true }));
  assert.equal(attempts, 1);
  assert.match(textFromMcpToolResult(result), /risultato-salvo/);
  assert.doesNotMatch(textFromMcpToolResult(result), /comando in background/);
});
