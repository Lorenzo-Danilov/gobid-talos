import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_UI } from "../src/core/config.js";
import type { AgentEvent } from "../src/core/types.js";
import { BottomInput } from "../src/tui/bottom-input.js";
import { makeTheme } from "../src/tui/branding.js";
import { OpenActivities, callActivity } from "../src/tui/live-activity.js";
import { renderPermissionPanel } from "../src/tui/permission-panel.js";
import { permissionQuestion } from "../src/tui/permission-question.js";
import { makeSink } from "../src/tui/repl.js";
import { ReviewStore } from "../src/tui/review-store.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";
import { activityHeadline } from "../src/tui/transcript-verbosity.js";
import { TurnSummary } from "../src/tui/turn-summary.js";

const theme = makeTheme(DEFAULT_UI, GOBIDGROUP_DARK);
const call = (name: string, input: Record<string, unknown>, id = name) => ({ type: "tool_call" as const, id, name, input });

function chat(columns = 90, verbosity: "low" | "medium" = "low") {
  const review = new ReviewStore(); review.begin("test");
  const input = new BottomInput({ review, promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null, onSubmit: async () => {}, onQuit() {}, verbosity: () => verbosity });
  const p = input as unknown as { active: boolean; running: boolean; alternateScreen: boolean; paintedRows: readonly string[]; cols(): number; rows(): number; render(): void; paint(rows: readonly string[]): void };
  p.active = true; p.alternateScreen = true; p.cols = () => columns; p.rows = () => 40; p.paint = rows => { p.paintedRows = rows; };
  const sink = makeSink(theme, () => columns, process.cwd(), {}, input);
  return { p, send: (event: unknown) => { review.record(event as AgentEvent); sink(event as AgentEvent); },
    view: () => { p.render(); return p.paintedRows.map(row => plainText(row).trimEnd()).join("\n"); },
    close: () => { sink.close(); input.setStatus(null); p.active = false; } };
}

test("the status says what is being done and on what", () => {
  assert.equal(callActivity(call("bash", { command: "node --version" })), "Esegue · node --version");
  assert.equal(callActivity(call("bash", { command: "npm t", description: "Lancia i test" })), "Lancia i test");
  assert.equal(callActivity(call("read_file", { path: "src/cli.js" })), "Legge · src/cli.js");
  assert.equal(callActivity(call("execute", { mode: "call", tool: "edit_file", args: { path: "a.ts" } })), "Modifica il file · a.ts");
  assert.equal(callActivity(call("execute", { mode: "program", code: "secret()" })), "Esegue un programma");
});

test("when a parallel tool ends the status returns to the one still running", () => {
  const open = new OpenActivities();
  open.start(call("read_file", { path: "a.ts" }, "1"));
  open.start(call("read_file", { path: "b.ts" }, "2"));
  assert.equal(open.finish("2"), "Legge · a.ts");
  assert.equal(open.finish("1"), "Valuta il risultato");
});

test("on a narrow terminal the status keeps the command whole and shortens only paths", () => {
  const f = chat(80);
  try {
    f.send({ type: "turn_start", turn: 1 });
    f.send({ type: "tool_call", call: call("bash", { command: "node src/cli.js --version" }) });
    assert.match(f.view(), /Esegue · node src\/cli\.js --version/);
    f.send({ type: "tool_result", result: { type: "tool_result", callId: "bash", output: "1.0.0" } });
    f.send({ type: "tool_call", call: call("read_file", { path: "src/deep/cli.js" }) });
    assert.match(f.view(), /Legge · cli\.js/);
  } finally { f.close(); }
});

test("while working the hint also says how to stop, without overflowing", () => {
  for (const columns of [40, 80]) {
    const f = chat(columns);
    try {
      f.p.running = true;
      const view = f.view();
      if (columns === 80) assert.match(view, /Tab mette in coda · Ctrl\+Enter invia subito · Esc interrompe/);
      assert.ok(f.p.paintedRows.every(row => terminalWidth(plainText(row)) <= columns));
    } finally { f.p.running = false; f.close(); }
  }
});

test("loading tools is silent unless every detail is asked for, but a failure stays visible", () => {
  const resolve = (f: ReturnType<typeof chat>, id: string, isError: boolean) => {
    f.send({ type: "tool_call", call: call("resolve", { names: ["read_file"] }, id) });
    f.send({ type: "tool_result", result: { type: "tool_result", callId: id, output: isError ? "catalog offline" : "{}", isError } });
  };
  const low = chat(), high = chat(90, "high");
  try {
    resolve(low, "1", false); resolve(high, "1", false);
    assert.doesNotMatch(low.view(), /Prepara gli strumenti/);
    assert.match(high.view(), /Prepara gli strumenti · file/);
    resolve(low, "2", true);
    assert.match(low.view(), /Lettura degli strumenti non riuscita · file/);
  } finally { low.close(); high.close(); }
});

test("a folded run names its commands and files", () => {
  const bash = (command: string, state = "ok") => ({ tool: "bash", input: { command }, state });
  assert.equal(activityHeadline([bash("ls -la"), bash("cd app && NODE_ENV=test /usr/bin/node a.js"), bash("ls")]), "Elenca i file · Esegue a.js");
  assert.equal(activityHeadline([bash("git status"), { tool: "read_file", input: { path: "src/a.ts" }, state: "error" }]), "Controlla le modifiche in git · Legge a.ts · 1 con errore");
  assert.equal(activityHeadline([bash("a"), bash("b"), bash("c"), bash("d"), bash("e")]), "Esegue a · Esegue b · Esegue c · altre 2");
});

test("a folded run prefers what commands had to do and always keeps the outcome in view", () => {
  const bash = (command: string, description: string, state = "ok") => ({ tool: "execute", input: { mode: "call", tool: "bash", args: { command, description } }, state });
  const items = [bash("sleep 2", "Prepara i dati di prova"), bash("grep -rn x", "Cerca gli errori nel codice", "error")];
  assert.equal(activityHeadline(items), "Prepara i dati di prova · Cerca gli errori nel codice · 1 con errore");
  assert.equal(activityHeadline(items, 60), "Prepara i dati di prova · un'altra · 1 con errore");
  for (const width of [30, 36, 44, 60]) {
    assert.ok(activityHeadline(items, width).length <= width);
    assert.match(activityHeadline(items, width), /1 con errore$/);
  }
});

test("a turn without file changes still closes with its outcome, a quick answer does not", () => {
  let now = 0;
  const summary = new TurnSummary(() => now);
  summary.start(); now = 4000;
  assert.equal(summary.render(theme, 80), "");
  summary.command(); summary.command();
  assert.equal(plainText(summary.render(theme, 80)), " ✓ Finito in 4s · 2 comandi");
  summary.reset(); summary.start(); now = 20_000;
  assert.equal(plainText(summary.render(theme, 80)), " ✓ Finito in 16s");
});

test("the permission panel asks a plain question and explains the selected choice next to it", () => {
  assert.equal(permissionQuestion("bash"), "Posso eseguire questo comando?");
  assert.equal(permissionQuestion("goal"), "Consenti: goal");
  assert.equal(permissionQuestion("permission_rule_ask"), "Posso procedere?", "internal names never reach the user");
  const prose = renderPermissionPanel({ title: "t", command: "Cartella da autorizzare", plainText: true, options: [{ label: "Si", detail: "" }], index: 0, columns: 80, rows: 24, theme });
  assert.doesNotMatch(prose.lines.map(plainText).join("\n"), /\$ Cartella/);
  const options = ["Si", "Auto", "No"].map(label => ({ label, detail: "spiega " + label }));
  for (const columns of [24, 100]) for (const rows of [12, 30]) {
    const view = renderPermissionPanel({ title: permissionQuestion("bash"), command: "ls", options, index: 1, columns, rows, theme });
    const text = view.lines.map(plainText), detail = text.findIndex(row => row.includes("spiega Auto"));
    assert.ok(detail > Math.max(...view.optionRows), text.join("\n"));
    assert.equal(view.optionRows.length, 3);
  }
});

test("a folded run keeps a blank row between the sentence and its commands", () => {
  const f = chat();
  try {
    f.send({ type: "turn_start", turn: 1 });
    f.send({ type: "text", delta: "Guardo prima la CLI." });
    for (const command of ["ls -la", "cat package.json", "node --version"]) {
      f.send({ type: "tool_call", call: call("bash", { command }, command) });
      f.send({ type: "tool_result", result: { type: "tool_result", callId: command, output: "ok" } });
    }
    assert.match(f.view(), /Guardo prima la CLI\.\n\n[^\n]*Elenca i file[^\n]*\n[^\n]*Legge package\.json[^\n]*\n[^\n]*Esegue uno script JavaScript/, "one row per command while the turn is running");
    f.send({ type: "done" });
    assert.match(f.view(), /Guardo prima la CLI\.\n\n ▸ Elenca i file · Legge package\.json · Esegue uno script JavaScript/);
  } finally { f.close(); }
});
