import { test } from "node:test";
import assert from "node:assert/strict";
import type { AgentEvent, Message } from "../src/core/types.js";
import type { Session } from "../src/core/session.js";
import { BottomInput } from "../src/tui/bottom-input.js";
import type { TuiTheme } from "../src/tui/branding.js";
import { getLanguage, setLanguage } from "../src/tui/i18n.js";
import { operationFailed, operationRows } from "../src/tui/operation-rows.js";
import { programSteps } from "../src/tui/program-presentation.js";
import { makeSink } from "../src/tui/repl.js";
import { ReviewStore } from "../src/tui/review-store.js";
import { resumeReplay } from "../src/tui/session-replay.js";
import { operationRow } from "../src/tui/shell-mode.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
import { activityHeadline, type TranscriptVerbosity } from "../src/tui/transcript-verbosity.js";

const plain = new Proxy({}, { get: () => (text: string) => text }) as TuiTheme;
const styled = new Proxy({}, { get: (_, key) => (text: string) => key === "bold" ? `\x1b[1m${text}\x1b[22m` : text }) as TuiTheme;
const RULE = /─{20}/;

function chat(level: TranscriptVerbosity = "low", theme: TuiTheme = plain) {
  const language = getLanguage(); setLanguage("it");
  const review = new ReviewStore(); review.begin("test");
  const input = new BottomInput({ review, promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null,
    onSubmit: async () => {}, onQuit: () => {}, verbosity: () => level });
  const p = input as unknown as { active: boolean; alternateScreen: boolean; paintedRows: readonly string[]; cols(): number; rows(): number;
    render(): void; paint(rows: readonly string[]): void };
  p.active = true; p.alternateScreen = true; p.cols = () => 100; p.rows = () => 50; p.paint = rows => { p.paintedRows = rows; };
  const sink = makeSink(theme, () => 100, process.cwd(), {}, input);
  const send = (event: AgentEvent): void => { review.record(event); sink(event); };
  let count = 0;
  const run = (name: string, args: Record<string, unknown>, output = "ok", isError = false): void => {
    const id = "c" + count++;
    send({ type: "tool_call", call: { type: "tool_call", id, name, input: args } });
    send({ type: "tool_result", result: { type: "tool_result", callId: id, output, isError } });
  };
  return { send, run, turn: (active: boolean) => input.setTurnActive(active), view: () => { p.render(); return p.paintedRows.map(plainText).join("\n"); },
    close: () => { input.setStatus(null); p.active = false; sink.close(); setLanguage(language); } };
}

test("what was done comes first and operations with no text between them share one row", () => {
  const f = chat();
  try {
    f.send({ type: "text", delta: "Controllo la versione." });
    f.run("bash", { command: "git status", description: "Stato del ramo" });
    f.run("output_page", { id: "tr1", page: 2 }, "riga");
    f.run("bash", { command: "npm view x", description: "Versione su npm" });
    const view = f.view();
    assert.match(view, /Controllo la versione\.\n\n ▸ Stato del ramo · Rilegge un risultato[^\n]* · Versione su npm\n/);
    assert.equal(view.match(/^ ▸ /gm)?.length, 1);
    assert.doesNotMatch(view, /\d+ (?:comandi|strumenti|operazioni)/);
  } finally { f.close(); }
});

test("a failed read takes one row with its reason, without an empty title above", () => {
  const f = chat();
  try {
    f.run("read_file", { path: "foto.png" }, "errore lettura: ENOENT: no such file or directory", true);
    const view = f.view();
    assert.match(view, /▸ Legge foto\.png · Non trovato: il file o la cartella non esiste/);
    assert.equal(view.split("\n").filter(row => /[Nn]on trovato/.test(row)).length, 1);
  } finally { f.close(); }
});

test("a thin rule sets the final answer apart only when the turn did some work", () => {
  const worked = chat(), quick = chat();
  try {
    worked.send({ type: "text", delta: "Guardo." });
    worked.run("bash", { command: "ls" });
    worked.send({ type: "text", delta: "Ecco il risultato." });
    worked.send({ type: "done" });
    assert.match(worked.view(), /Guardo\.[\s\S]*▸[\s\S]*─{20,}\n\n Ecco il risultato\./);
    assert.equal(worked.view().split("\n").filter(row => RULE.test(row)).length, 1);
  } finally { worked.close(); }
  try {
    quick.send({ type: "text", delta: "Ciao." });
    quick.send({ type: "done" });
    assert.doesNotMatch(quick.view(), RULE);
  } finally { quick.close(); }
});

test("a reopened chat keeps the same rule, spacing and names as the live one", () => {
  const language = getLanguage(); setLanguage("it");
  try {
    const messages: Message[] = [
      { role: "user", content: [{ type: "text", text: "Apri Claude" }] },
      { role: "assistant", content: [{ type: "text", text: "Lo apro." }, { type: "tool_call", id: "a", name: "execute", input: { mode: "call", tool: "computer_launch", args: { app: "Claude" } } }] },
      { role: "tool", content: [{ type: "tool_result", callId: "a", output: "{}" }] },
      { role: "assistant", content: [{ type: "text", text: "Claude è aperto." }] },
      { role: "user", content: [{ type: "text", text: "grazie" }] },
      { role: "assistant", content: [{ type: "text", text: "Prego." }] },
    ];
    const session = { nodeChain: () => messages.map((message, index) => ({ id: String(index), message })), activityArchives: () => [], entries: () => [] } as unknown as Session;
    const text = plainText(resumeReplay(session, plain, 100));
    assert.match(text, /─{20,}\n\n Claude è aperto\./);
    assert.equal(text.split("\n").filter(row => RULE.test(row)).length, 1);
    assert.doesNotMatch(text, /computer_launch|Operazione/);
  } finally { setLanguage(language); }
});

test("an outcome that does not fit moves below its operation and a failed workflow never looks successful", () => {
  const [short, none] = operationRows("Cerca  nel codice", "3 risultati", false, 80, " ", styled);
  assert.match(plainText(short), /● {2}Cerca nel codice 3 risultati|● {2}Cerca {1,2}nel codice 3 risultati/);
  assert.deepEqual(none, []);
  const reason = "Non eseguito: la richiesta del modello era scritta male e va ripetuta con i valori giusti ".repeat(4);
  const [header, details] = operationRows("Workflow avvia rilascio", reason, true, 60, " ", styled);
  assert.match(plainText(header), /× {2}Workflow avvia rilascio$/);
  assert.equal(details.length, 2);
  for (const row of details) assert.ok(terminalWidth(plainText(row)) <= 61, row);
  const call = { name: "workflow", input: { action: "run", name: "x" } };
  assert.equal(operationFailed(call, "✗ x · failed · run-1\n  ✗ Test (failed · 2.0 s)"), true);
  assert.equal(operationFailed(call, "✓ x · succeeded · run-1\n  ✓ Test (succeeded · 2.0 s)"), false);
});

test("a phrase is emphasized whole and specific steps come before generic ones", () => {
  assert.match(operationRow("Note di rilascio  ", "success", 60, styled), /\x1b\[1mNote di rilascio\x1b\[22m/);
  assert.match(operationRow("Legge a.ts", "success", 60, styled), /\x1b\[1mLegge\x1b\[22m a\.ts/);
  const language = getLanguage(); setLanguage("it");
  try {
    const code = 'await tools.read_file({}); await tools.workflow({action:"run",name:"rilascio"});';
    assert.deepEqual(programSteps(code).map(step => step.text), ["Workflow: avvia rilascio", "Legge"]);
    const program = { tool: "execute", input: { mode: "program", code: "await tools.read_file({})" }, state: "ok" };
    const named = { tool: "bash", input: { command: "x", description: "Conta i test" }, state: "ok" };
    assert.equal(activityHeadline([program, named]), "Conta i test · Legge");
  } finally { setLanguage(language); }
});

test("a failed answer leaves its reason in the chat in plain words", () => {
  const f = chat();
  try {
    f.send({ type: "text", delta: "Controllo il server." });
    f.send({ type: "error", message: "fetch failed: connect ETIMEDOUT 10.0.0.1:443" });
    assert.match(f.view(), /Controllo il server\.\n\n × Connessione non riuscita\n/);
    f.send({ type: "text", delta: "Riprovo." });
    f.send({ type: "error", message: '529 {"error":{"type":"overloaded_error"}}' });
    assert.match(f.view(), /× Provider temporaneamente occupato\n/);
  } finally { f.close(); }
});

test("a question stays with its answer and an automatic summary says why it happened", () => {
  const f = chat();
  try {
    f.run("ask_user", { question: "Tengo anche il vecchio accesso?" }, "risposta utente: Si, per ora");
    f.send({ type: "compacted", tokensBefore: 182000, tokensAfter: 24000, summary: "uno\ndue\ntre" });
    const view = f.view();
    assert.match(view, /Tengo anche il vecchio accesso\?\n └ Hai risposto: Si, per ora/);
    assert.match(view, /※ Riepilogo · chat riassunta per fare spazio\n {3}182\.000 → 24\.000 token\n {3}uno\n {3}due\n {3}tre/);
    assert.doesNotMatch(view, /risposta utente|\/compact|\/expand/);
  } finally { f.close(); }
});

const SCREEN = "shell86 [in corso] bash /tmp/talos-1000/lab/avvia.sh\n100x44, cursore alla riga 4, colonna 1\n\n$ npm test\n12 pass";
const FULL_SCREEN = "shell86 [in corso] bash /tmp/talos-1000/lab/avvia.sh\n100x44, cursore alla riga 4, colonna 1, programma a schermo intero\n\nBenvenuto";

test("a program that keeps typing and looking at a terminal takes one row with its purpose and the last step", () => {
  const f = chat();
  try {
    f.turn(true);
    f.send({ type: "tool_call", call: { type: "tool_call", id: "p", name: "execute", input: { mode: "program", code: "await tools.terminal_read({})" } } });
    f.run("terminal_open", { command: "bash avvia.sh", description: "Prova dei test" }, FULL_SCREEN);
    f.run("terminal_write", { id: "shell86", text: "controlla i test", wait_ms: 600 }, FULL_SCREEN);
    assert.match(f.view(), /Terminale Prova dei test +· scritto “controlla i test”/); assert.doesNotMatch(f.view(), /In corso/);
    f.run("terminal_write", { id: "shell86", keys: ["enter"], wait_ms: 5000 }, SCREEN);
    for (let look = 0; look < 12; look++) f.run("terminal_read", { id: "shell86", wait_ms: 200 + look }, SCREEN);
    const working = f.view();
    assert.equal(working.match(/Terminale/g)?.length, 1); assert.match(working, /Terminale Prova dei test +· 12 pass/); assert.doesNotMatch(working, /×\d|Guarda|Scrive/);
    assert.doesNotMatch(working, /shell86|avvia\.sh|prima/);
    f.send({ type: "tool_result", result: { type: "tool_result", callId: "p", output: "ok" } });
    f.send({ type: "text", delta: "Fatto." }); f.send({ type: "done" }); f.turn(false);
    assert.equal(f.view().match(/^ ▸ /gm)?.length, 1); assert.match(f.view(), /^ ▸ [^\n]*Terminale Prova dei test/m); assert.doesNotMatch(f.view(), /altre \d+/);
  } finally { f.close(); }
});

test("while working a failed command shows its reason next to its name", () => {
  const f = chat();
  try {
    f.turn(true);
    f.run("bash", { command: "ls x", description: "Elenco dei file" }, "ls: cannot access 'x': No such file or directory\n(uscita 2)", true);
    f.run("bash", { command: "node a.js", description: "Prova" }, "uno\ndue\n(uscita 3)", true);
    assert.match(f.view(), /Elenco dei file +· ls: cannot access 'x'/); assert.match(f.view(), /Prova +· uscita 3/); assert.doesNotMatch(f.view(), /non riuscito/);
  } finally { f.close(); }
});

test("repeated calls to the same server share a row, a single one keeps its card", () => {
  for (const [times, rows] of [[1, 0], [4, 1]] as const) {
    const f = chat();
    try {
      for (let call = 0; call < times; call++) f.run("mcp__dokploy__run", { command: "stato " + call }, "riga uno\nriga due\nriga tre");
      f.send({ type: "text", delta: "Fatto." }); f.send({ type: "done" });
      assert.equal(f.view().match(/^ ▸ dokploy[^\n]*altre?/gm)?.length ?? 0, rows);
    } finally { f.close(); }
  }
});

test("a workflow that waited for its end keeps the failed step in the chat", () => {
  const f = chat("low", styled);
  try {
    const inputs = { versione: "0.1.26", versione_estensione: "0.14.9" };
    f.run("workflow", { action: "run", name: "talos-rilascio-prepara", inputs, background: false },
      "✗ talos-rilascio-prepara · failed · run-1\n  ✓ Versioni (succeeded · 1.0 s)\n  ✗ Test rilascio (failed · 39.5 s)");
    assert.match(f.view(), /× {2}Workflow avvia talos-rilascio-prepara[^\n]*\n └ {2}✗ fallito al passo Test rilascio/);
  } finally { f.close(); }
});
