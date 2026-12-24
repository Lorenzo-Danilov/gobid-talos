import {mkdtempSync,writeFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import type { AgentEvent, ToolCallPart } from "../src/core/types.js";
import { makeSink } from "../src/tui/repl.js";
import { ReviewStore } from "../src/tui/review-store.js";
import { ExtensionHost } from "../src/extensions/loader.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { BottomInput } from "../src/tui/bottom-input.js";
import { buildUsageFooter } from "../src/tui/usage-footer.js";
import { SessionUsageState } from "../src/tui/session-usage.js";
import { CostTracker } from "../src/tui/cost-tracker.js";
import type { PromptQueue } from "../src/tui/prompt-queue.js";
import { reviewDetailLines } from "../src/tui/review-detail.js";
import { livePreview, liveResultSummary, userQuestionOutput } from "../src/tui/live-output.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
import { renderAssistantSegment, type TuiTheme } from "../src/tui/branding.js";
import { commandPreview, commandOutput } from "../src/tui/command-transcript.js";
import { createToolRegistry } from "../src/core/bootstrap.js";
import { createToolExecutor } from "../src/core/tool-executor.js";
import { getLanguage, setLanguage } from "../src/tui/i18n.js";

const theme = new Proxy({}, { get: () => (s: string) => s }) as TuiTheme;

test("footer combined: pending message sits directly above input with status and indented text", () => {
  for (const width of [64, 80, 120, 160]) {
    const state = new SessionUsageState(new CostTracker());
    state.cost.record("chatgpt/gpt-6-astra", { inputTokens: 895415, outputTokens: 7368 }, true);
    state.limits.set("chatgpt", { providerId: "chatgpt", capturedAt: Date.now(), windows: [
      { id: "week", label: "Settimanale", utilization: 0.17, resetAt: Date.now() + 6 * 86400000 },
    ] });
    const footer = () => buildUsageFooter({ model: "chatgpt/gpt-6-astra", cwd: "/test", width, fast: true, effort: "medium",
      contextTokens: 199500, contextWindow: 1050000, contextArchive: [{ at: 1, tokens: 77200 }, { at: 2, tokens: 77200 }] }, theme, state, "chatgpt");
    const input = new BottomInput({ promptText: () => "> ", footerLines: () => footer().slice(0, 1),
      belowInputLines: () => footer().slice(1), hint: () => "", completion: () => null, onSubmit: async () => {}, onQuit: () => {} });
    const probe = input as unknown as { active: boolean; running: boolean; tokensOut: number; queue: PromptQueue;
      render(): void; cols(): number; layout(): { lines: string[]; inputStart: number } };
    probe.active = true; probe.running = true; probe.render = () => {}; probe.cols = () => width; probe.tokensOut = 99999;
    probe.queue.add("togli anche la pagina cantiere 3d e aggiorna tutti i riferimenti");
    probe.queue.add("secondo messaggio completo"); probe.queue.add("terzo messaggio completo");
    const sink = makeSink(theme, () => width, process.cwd(), {}, input);
    try {
      sink({ type: "status", label: "Leggo i file" });
      sink({ type: "status", category: "context", label: "166 risultati archiviati (154.4k token liberati)" });
      const view = probe.layout();
      const text = plainText(view.lines.join("\n"));
      assert.match(plainText(view.lines[0]!), width < 100 ? /Leggo i file.*· \d+s$/ : /Leggo i file.*esc per interrompere/);
      if (width < 100) assert.doesNotMatch(plainText(view.lines[0]!), /Esc/i);
      assert.doesNotMatch(view.lines[0]!, /Alt\+S/);
      const quota = view.lines.findIndex(line => plainText(line).includes("7g 83%"));
      const context = view.lines.findIndex(line => plainText(line).includes("attivo 199.5k"));
      assert.ok(quota > view.inputStart);
      assert.ok(context >= 0 && context < view.inputStart);
      assert.match(text, /Messaggi in coda · 3/);
      assert.match(text, /secondo messaggio completo/);
      assert.match(text, /terzo messaggio completo/);
      assert.match(text, /^ └  Shift\+← modifica ultimo/m);
      assert.match(text, /gpt-6-astra · fast · medium/);
      assert.doesNotMatch(text, /166 risultati|895|7368|99.999|Invio accoda|\[GPT\]/);
      for (const line of view.lines) assert.ok(terminalWidth(line) < width);
      assert.equal(probe.queue.length, 3, "compacting the preview never removes queued text");
    } finally { input.setStatus(null); probe.active = false; }
  }
});
function fixture(width = 80, extensionOwner?: (name: string) => string | undefined, replay = false) {
  const lines: string[] = [];
  const notices: { label: string | null; state?: string }[] = [];
  const writes: string[] = [];
  const folds: { start: number; end: number; summary: string }[] = [];
  const review = new ReviewStore();
  review.begin("Verifica transcript");
  const ctl = {
    review,
    write: (text: string) => { writes.push(text); lines.push(...text.replace(/\n+$/, "").split("\n")); },
    logLength: () => lines.length,
    setLogLine: (index: number, text: string) => { lines[index] = text; },
    getLogLine: (index: number) => lines[index],
    fold: (start: number, end: number, summary: string) => { folds.push({ start, end, summary }); return folds.length - 1; },
    updateFold: (id: number, end: number, summary: string) => { Object.assign(folds[id]!, { end, summary }); },
    updateFoldSummary: (id: number, summary: string) => { folds[id]!.summary = summary; },
    closeFold: (id: number, summary: string) => { Object.assign(folds[id]!, { end: lines.length, summary }); },
    setStatus: () => {}, setTokens: () => {}, setRoomStatus: (label: string | null, state?: string) => { notices.push({ label, state }); },
  } as unknown as Parameters<typeof makeSink>[4];
  const sink = makeSink(theme, () => width, process.cwd(), {}, ctl, undefined, replay, extensionOwner);
  const send = (event: AgentEvent) => { review.record(event); sink(event); };
  const call = (id: string, name = "bash", input: ToolCallPart["input"] = { command: `comando ${id}` }) =>
    send({ type: "tool_call", call: { type: "tool_call", id, name, input } });
  const result = (id: string, output = "ok", isError = false) =>
    send({ type: "tool_result", result: { type: "tool_result", callId: id, output, isError } });
  const collapsed = () => plainText(lines.flatMap((line, i) => {
    const fold = folds.find(f => i >= f.start && i < f.end);
    return fold ? i === fold.start ? [fold.summary] : [] : [line];
  }).join("\n"));
  const visible = () => plainText(lines.join("\n"));
  return { lines, writes, folds, review, send, call, result, visible, collapsed, notices };
}

test("runtime interruption and turn limits are localized in chat and review", () => {
  const original = getLanguage();
  const message = "pausa al tetto di 37 turni per questo giro (TALOS_MAX_TURNS per alzarlo); la validazione del piano riprende le attivita rimaste";
  try {
    for (const [language, interrupted, limit, error] of [
      ["it", "Risposta interrotta", "37 turni", "Errore"],
      ["en", "Response interrupted", "37 turns", "Error"],
      ["es", "Respuesta interrumpida", "37 turnos", "Error"],
      ["de", "Antwort unterbrochen", "37 Durchläufen", "Fehler"],
    ] as const) {
      setLanguage(language);
      const f = fixture(200);
      f.send({ type: "text", delta: "Partial output" });
      f.send({ type: "error", message });
      f.send({ type: "done" });
      const visible = f.visible();
      assert.ok(visible.includes(interrupted), visible);
      const status = f.notices.map(n => n.label).join("\n");
      assert.ok(status.includes(`${error}:`), status);
      assert.ok(status.includes(limit), status);
      assert.ok(status.includes("TALOS_MAX_TURNS"));
      const notice = f.review.entries().find(e => e.state === "error")!;
      assert.equal(notice.title, error);
      assert.ok(notice.output?.includes(limit));
    }
  } finally { setLanguage(original); }
});

test("task call and result notices follow the current language without translating identifiers", () => {
  const original = getLanguage();
  const cases = [
    ["it", ["attività {id} avviata", "attività {id} completata", "attività {id} non riuscita"]],
    ["en", ["task {id} started", "task {id} completed", "task {id} failed"]],
    ["es", ["tarea {id} iniciada", "tarea {id} completada", "tarea {id} fallida"]],
    ["de", ["Aufgabe {id} gestartet", "Aufgabe {id} abgeschlossen", "Aufgabe {id} fehlgeschlagen"]],
  ] as const;
  const f = fixture();
  try {
    for (const [language, expected] of cases) {
      setLanguage(language);
      for (const group of ["master", "frontend"]) {
        for (const [index, status] of ["running", "completed", "failed"].entries()) {
          const callId = `${language}-${group}-${status}`;
          const label = expected[index]!.replace("{id}", group === "master" ? "T12" : "frontend/T12");
          const state = status === "completed" ? "done" : status;
          f.call(callId, "gobidgroup_mark", { task: "T12", group, status });
          assert.deepEqual(f.notices.at(-1), { label, state });
          const beforeResult = f.notices.length;
          f.result(callId);
          assert.equal(f.notices.length, beforeResult + 1);
          assert.deepEqual(f.notices.at(-1), { label, state });
        }
      }
    }
  } finally { setLanguage(original); }
});

test("background polls suppress identical snapshots, preserve changes and errors in review", () => {
  const f = fixture();
  for (const [id, output, failed] of [
    ["p1", "bg20 [done · uscita 0]\nTests passed", false],
    ["p2", "bg20 [done · uscita 0]\nTests passed", false],
    ["p3", "bg20 [done · uscita 0]\nNew output", false],
    ["p4", "bg20 unavailable", true],
  ] as const) {
    f.call(id, "bash_output", { id: "bg20" }); f.result(id, output, failed);
  }
  assert.equal((f.visible().match(/Processo in background/g) ?? []).length, 3);
  assert.match(f.visible(), /× Processo in background/);
  assert.match(f.visible(), /bg20 unavailable/);
  assert.equal(f.review.entries().length, 4);
  assert.match(f.review.entries()[2]!.output!, /New output/);
});

test("live preview: newline e ANSI esterni non diventano righe o comandi terminale", () => {
  const input = "prima\nseconda\t你好\x1b[2J\x1b]0;evil\x07".repeat(20);
  for (const width of [0, 1, 8, 16, 32, 80]) {
    const preview = livePreview(input, width);
    assert.ok(terminalWidth(preview) <= width);
    assert.doesNotMatch(preview, /\n|\x1b\[2J|evil/);
  }
});

test("live result: output multilinea o molto lungo ha sintesi e accesso ai dettagli", () => {
  for (const width of [16, 32, 48, 80, 120]) {
    const summary = liveResultSummary("\n" + "risultato ".repeat(40) + "\nultima riga", null, width);
    assert.ok(terminalWidth(summary) <= width - 7, `${width}: ${summary}`);
    assert.doesNotMatch(summary, /Show more/);
    assert.doesNotMatch(summary, /\n/);
  }
  assert.equal(liveResultSummary("\n\n", null, 80), "nessun output");
});

test("sink: tool bounded a celle e dati originali completi nella review", () => {
  for (const width of [16, 32, 48, 80, 120]) {
    const f = fixture(width);
    const command = "printf primo\n" + "你好 ".repeat(80);
    const output = Array.from({ length: 90 }, (_, i) => `risultato integrale ${i}`).join("\n");
    f.call("c", "bash", { command });
    f.result("c", output);
    f.send({ type: "done" });
    for (const line of f.lines) assert.ok(terminalWidth(line) < width, `${width}: ${plainText(line)}`);
    const entry = f.review.entries().find(e => e.tool === "bash")!;
    assert.equal(entry.input?.["command"], command);
    assert.equal(entry.output, output);
    assert.match(reviewDetailLines(entry, "output", 80, theme).join("\n"), /risultato integrale 89/);
    assert.doesNotMatch(f.visible(), /risultato integrale 89/);
    const toolWrite = f.writes.find(row => row.includes("◇ "))!;
    assert.ok(toolWrite.endsWith("\n"), "readline deve separare call e risultato");
  }
});

test("sink: run_program ha un blocco compatto separato, codice completo in revisione", () => {
  const f = fixture();
  f.call("p", "run_program", { code: "const secretLongSource = 1;\nreturn secretLongSource;" });
  f.result("p");
  f.send({ type: "done" });
  assert.match(f.visible(), /▸ Programma  JavaScript · 2 righe/);
  assert.equal(f.folds.length, 0);
  assert.doesNotMatch(f.visible(), /run_program|\\n|\{"code"/);
  assert.match(String(f.review.entries()[0]?.input?.["code"]), /secretLongSource/);
  assert.match(reviewDetailLines(f.review.entries()[0]!, "input", 80, theme).join("\n"), /return secretLongSource;/);
});

test("sink: piani e note GobidGroup restano separati e leggibili", () => {
  const f = fixture();
  f.call("plan", "gobidgroup_plan", { title: "Piano dettagliato", tasks: ["Leggere", "Modificare"] });
  f.result("plan", "piano creato");
  assert.equal(f.folds.length, 0);
  assert.match(f.visible(), /Piano dettagliato/);
  for (const name of ["gobidgroup_note", "gobidgroup_skill", "gobidgroup_addrooms", "gobidgroup_status"]) {
    f.call(name, name, { task: "T01", text: "dettaglio interno" });
    f.result(name, "risultato interno completo");
  }
  f.call("shell", "bash", { command: "git diff --stat" });
  f.result("shell", "2 files changed");
  f.send({ type: "done" });
  assert.equal(f.folds.length, 0, "nessun accorpamento automatico");
  assert.match(f.visible(), /▸ Annota /);
  assert.match(f.visible(), /▸ Bash  git diff --stat\n\s+└ 2 files changed/);
  assert.match(f.visible(), /risultato interno completo/);
  assert.equal(f.review.entries().length, 6);
  assert.equal(f.review.entries().find(e => e.tool === "gobidgroup_note")?.output, "risultato interno completo");
});

test("sink: programma e tool figli sono separati, senza duplicare execute o nascondere errori", () => {
  const f = fixture();
  f.call("wrapper", "execute", { mode: "program", code: "await tools.gobidgroup_note({});" });
  f.send({ type: "tool_call", parentId: "wrapper", call: { type: "tool_call", id: "program", name: "run_program", input: { code: "await tools.gobidgroup_note({});" } } });
  f.send({ type: "tool_call", parentId: "program", call: { type: "tool_call", id: "note", name: "gobidgroup_note", input: { text: "nota interna" } } });
  f.send({ type: "tool_result", parentId: "program", result: { type: "tool_result", callId: "note", output: "nota salvata", isError: false } });
  f.send({ type: "tool_result", parentId: "wrapper", result: { type: "tool_result", callId: "program", output: "nota salvata", isError: false } });
  f.result("wrapper", "nota salvata");
  f.call("bad", "gobidgroup_addrooms", { tasks: ["Altro"] });
  f.result("bad", "IMPOSSIBILE AGGIUNGERE ATTIVITÀ", true);
  f.call("status", "gobidgroup_status"); f.result("status", "stato aggiornato");
  f.send({ type: "done" });
  assert.doesNotMatch(f.visible(), /await tools|execute\(|run_program/);
  assert.equal((f.visible().match(/nota salvata/g) ?? []).length, 1);
  assert.match(f.visible(), /▸ Annota .*nota interna/);
  assert.match(f.visible(), /nota salvata/);
  assert.match(f.visible(), /stato aggiornato/);
  assert.match(f.visible(), /IMPOSSIBILE AGGIUNGERE ATTIVITÀ/);
  assert.equal(f.folds.length, 0);
  assert.equal(f.review.entries().find(e => e.state === "error")?.tool, "gobidgroup_addrooms");
});

test("sink: errore resta visibile dopo ondate successive e non finisce in un fold", () => {
  const f = fixture();
  f.call("a"); f.result("a");
  f.call("b"); f.result("b", "\nACCESSO NEGATO\nstack dettagliato", true);
  f.call("c"); f.result("c"); f.call("d"); f.result("d");
  f.send({ type: "done" });
  assert.match(f.visible(), /× Bash  comando b/);
  assert.match(f.visible(), /ACCESSO NEGATO/);
  assert.match(f.visible(), /stack dettagliato/);
  assert.equal(f.folds.length, 1, "solo le operazioni riuscite vengono aggregate");
  assert.equal(f.review.entries().find(e => e.state === "error")?.output, "\nACCESSO NEGATO\nstack dettagliato");
});

test("sink: steering e domande restano visibili tra le operazioni", () => {
  const f = fixture();
  f.call("a"); f.result("a"); f.call("b"); f.result("b");
  f.send({ type: "user_message", text: "Mantieni i dati", at: 100 });
  f.call("q", "ask_user", { question: "Quale ambiente?" }); f.result("q", "Produzione");
  f.call("c"); f.result("c"); f.call("d"); f.result("d");
  f.send({ type: "done" });
  assert.match(f.visible(), /Mantieni i dati/);
  assert.match(f.visible(), /Quale ambiente/);
  assert.match(f.visible(), /Produzione/);
});

test("sink: chunk streaming restano ordinati tra tool, aggiornamento e risultato", () => {
  const f = fixture();
  f.send({ type: "text", delta: "Analizzo " });
  f.send({ type: "text", delta: "il progetto." });
  f.call("a"); f.result("a"); f.call("b"); f.result("b");
  f.send({ type: "text", delta: "Correggo " });
  f.send({ type: "text", delta: "il layout." });
  f.call("c"); f.result("c");
  f.send({ type: "text", delta: "Modifica " });
  f.send({ type: "text", delta: "verificata." });
  f.send({ type: "done" });
  const transcript = f.visible();
  assert.match(transcript, /Analizzo il progetto/);
  assert.match(transcript, /Correggo il layout/);
  assert.match(transcript, /Modifica verificata/);
  assert.doesNotMatch(transcript, /TALOS|Aggiornamento|Risultato/);
  assert.ok(transcript.indexOf("Analizzo") < transcript.indexOf("Correggo"));
  assert.ok(transcript.indexOf("Correggo") < transcript.indexOf("Modifica"));
});

test("assistant: prose stretta non impone il vecchio minimo di 30 colonne", () => {
  for (const width of [16, 24, 32, 80]) {
    const rendered = renderAssistantSegment("Una risposta leggibile anche su un terminale stretto.", theme, width);
    for (const line of rendered.split("\n")) assert.ok(terminalWidth(line) < width, `${width}: ${line}`);
  }
});

test("sink con BottomInput reale: blocchi separati e review conserva i dettagli", () => {
  const review = new ReviewStore();
  const input = new BottomInput({ review, promptText: () => ">", footerLines: () => [], hint: () => "",
    completion: () => null, onSubmit: async () => {}, onQuit: () => {} });
  const probe = input as unknown as { active: boolean; render(): void;
    log: string[]; folds: { start: number; end: number; expanded: boolean; summary: string }[] };
  probe.active = true;
  probe.render = () => {};
  const sink = makeSink(theme, () => 64, process.cwd(), {}, input as unknown as Parameters<typeof makeSink>[4]);
  const send = (event: AgentEvent) => { review.record(event); sink(event); };
  for (const id of ["a", "b", "c"]) {
    send({ type: "tool_call", call: { type: "tool_call", id, name: "read_file", input: { path: `comando-${id}` } } });
    send({ type: "tool_result", result: { type: "tool_result", callId: id, isError: id === "c",
      output: id === "c" ? "FALLIMENTO VISIBILE\ndiagnostica intera" : "prima riga\ndettaglio conservato" } });
  }
  send({ type: "done" });
  assert.equal(probe.folds.length, 1);
  for (const id of ["a", "b", "c"]) assert.ok(probe.log.some(line => line.includes(`comando-${id}`)));
  assert.ok(probe.log.some(line => line.includes("FALLIMENTO VISIBILE")));
  assert.equal(input.expandFold(), true);
  assert.match(review.entries()[0]!.output!, /dettaglio conservato/);
  assert.equal(input.toggleFold(), true);
});

test("sink: comandi distinti restano visibili con anteprima e output integrale in revisione", () => {
  const f = fixture();
  for (const [id, command] of [["a", "git status --short"], ["b", "rg -n 'colore' src"], ["c", "bun test"]]) {
    f.call(id!, "bash", { command });
    assert.match(f.visible(), id === "b" ? /◇ Cerca “colore” in src/ : /◇ Bash/);
    f.result(id!, Array.from({ length: 10 }, (_, i) => `${id}: risultato ${i}`).join("\n"));
  }
  assert.equal(f.folds.length, 1);
  assert.equal((f.visible().match(/▸ (?:Bash|Cerca “colore” in src)/g) ?? []).length, 3);
  assert.doesNotMatch(f.visible(), /Esegue|operazioni|Ctrl\+O/);
  for (const id of ["a", "b", "c"]) {
    assert.match(f.visible(), new RegExp(`${id}: risultato 1`));
    assert.doesNotMatch(f.visible(), new RegExp(`${id}: risultato 2`));
  }
  assert.match(f.visible(), /\+ 8 righe/);
  const entry = f.review.entries()[0]!;
  assert.match(reviewDetailLines(entry, "input", 80, theme).join("\n"), /git status --short/);
  assert.doesNotMatch(reviewDetailLines(entry, "input", 80, theme).join("\n"), /"command"/);
  assert.match(reviewDetailLines(entry, "output", 80, theme).join("\n"), /a: risultato 9/);
});

test("sink: esiti paralleli sono associati al comando corretto e mai collassati", () => {
  const f = fixture();
  f.call("a", "bash", { command: "git status" });
  f.call("b", "bash", { command: "bun test" });
  f.result("b", "TEST SUPERATI");
  f.result("a", "WORKTREE PULITO");
  const visible = f.visible();
  assert.match(visible, /▸ Bash  bun test\n\s+└ TEST SUPERATI/);
  assert.match(visible, /▸ Bash  git status\n\s+└ WORKTREE PULITO/);
  assert.equal(f.folds.length, 1);
});

test("sink: risultati generici paralleli ripetono la propria intestazione e separano i blocchi", () => {
  const f = fixture();
  f.call("r", "recall", { query: "progetto" });
  f.call("p", "run_program", { code: "return 42;" });
  f.result("r", "DATI DEL PROGETTO");
  f.result("p", "VALORE 42");
  const text = f.visible();
  assert.match(text, /▸ Cerca nella memoria [^\n]+\n[^\n]+DATI DEL PROGETTO/);
  assert.match(text, /▸ Programma  JavaScript · 1 riga\n[^\n]+VALORE 42/);
  assert.match(text, /DATI DEL PROGETTO\n\s*\n[^\n]+▸ Programma/);
  assert.equal(f.folds.length, 0);
});

test("sink: execute mostra solo il comando figlio, gli errori dei wrapper rimangono visibili", () => {
  const f = fixture();
  f.call("wrapper", "execute", { mode: "call", tool: "bash", args: { command: "git status" }, revision: "catalog-v1" });
  f.send({ type: "tool_call", parentId: "wrapper", call: { type: "tool_call", id: "child", name: "bash", input: { command: "git status" } } });
  f.send({ type: "tool_result", parentId: "wrapper", result: { type: "tool_result", callId: "child", output: "PULITO", isError: false } });
  f.result("wrapper", "PULITO");
  assert.equal((f.visible().match(/git status/g) ?? []).length, 1);
  assert.equal((f.visible().match(/PULITO/g) ?? []).length, 1);
  assert.doesNotMatch(f.visible(), /execute|catalog-v1|args/);
  f.call("bad", "execute", { mode: "call", tool: "bash", args: { command: "git diff" }, revision: "vecchia" });
  f.result("bad", "stale_contract: risolvi il contratto", true);
  assert.match(f.visible(), /× Bash  git diff/);
  assert.match(f.visible(), /stale_contract/);
});

test("sink: background e interruzioni non risultano completati", () => {
  const f = fixture();
  f.call("bg", "bash", { command: "bun run dev", background: true });
  f.result("bg", "comando in background [bg1]: bun run dev\nusa bash_output");
  assert.match(f.visible(), /◇ Bash  bun run dev/);
  f.call("unfinished", "bash", { command: "bun test" });
  f.send({ type: "done" });
  assert.match(f.visible(), /× Bash  fermato  ·  bun test/);
  assert.doesNotMatch(f.visible(), /▸ Bash/);
});

test("sink: executor compatto reale conserva il comando, senza duplicare errori del figlio", async () => {
  const f = fixture();
  const tools = createToolRegistry({ TALOS_TOOL_PROFILE: "compact" });
  tools.register({ ...tools.get("bash")!, handler: async () => ({ output: "COMANDO FALLITO", isError: true }) });
  const exec = createToolExecutor({ cwd: process.cwd(), tools, signal: new AbortController().signal, confirm: async () => true }, {
    onCall: (call, parentId) => f.send({ type: "tool_call", call, parentId }),
    onResult: (_call, result, parentId) => f.send({ type: "tool_result", result, parentId }),
  });
  await exec({ type: "tool_call", id: "actual", name: "execute", input: {
    mode: "call", revision: tools.revision, tool: "bash", args: { command: "bun test" },
  } });
  assert.equal((f.visible().match(/bun test/g) ?? []).length, 1);
  assert.equal((f.visible().match(/COMANDO FALLITO/g) ?? []).length, 1);
  assert.match(f.visible(), /× Bash/);
  assert.equal(f.review.entries().length, 2, "il registro mantiene anche il wrapper originale");
});

test("sink: il limite dello scrollback non fa riscrivere contenuti diversi dal comando", () => {
  const f = fixture();
  f.call("old", "bash", { command: "git status" });
  const index = f.lines.findIndex(line => line.includes("Esegue"));
  f.lines[index] = "Contenuto successivo dopo lo scorrimento del log";
  f.result("old", "PULITO");
  assert.equal(f.lines[index], "Contenuto successivo dopo lo scorrimento del log");
  assert.match(f.visible(), /▸ Bash  git status\n\s+└ PULITO/);
});

test("command preview: Unicode, ANSI esterni e comandi multilinea rimangono entro il viewport", () => {
  const source = "rg -n '你好' src\x1b[2J\x1b]0;evil\x07\n" + "echo dati\n".repeat(20);
  for (const width of [16, 32, 48, 80, 120]) {
    const lines = [...commandPreview(source, theme, width).lines, ...commandOutput(source, theme, width)];
    for (const line of lines) {
      assert.ok(terminalWidth(line) < width, `${width}: ${line}`);
      assert.doesNotMatch(line, /\x1b\[2J|evil|\n/);
    }
    assert.match(lines.join("\n"), /\+ \d+/);
  }
  const f = fixture();
  f.call("multi", "bash", { command: "rg -n 'colore' src\nbun test", shell: "powershell" });
  const input = reviewDetailLines(f.review.entries()[0]!, "input", 80, theme).join("\n");
  assert.match(input, /1 │ rg -n 'colore' src\n2 │ bun test/);
  assert.match(input, /Parametri[\s\S]*powershell/);
  assert.doesNotMatch(input, /\\n/);
});

test("sink: messaggio prioritario nel transcript ed errore integrale nello stato e nei dettagli", () => {
  for (const width of [16, 32, 48, 80]) {
    const f = fixture(width);
    f.send({ type: "user_message", text: "Mantieni i dati esistenti. ".repeat(6) + "Ultima istruzione 你好", at: 100 });
    f.send({ type: "error", message: "Diagnostica senza perdita ".repeat(8) + "Fine errore" });
    for (const line of f.lines) assert.ok(terminalWidth(line) < width, `${width}: ${line}`);
    const text = plainText(f.lines.join(" ")).replace(/▌/g, " ");
    assert.match(text, /Ultima\s+istruzione\s+你好/);
    assert.doesNotMatch(text, /Diagnostica senza perdita/);
    assert.equal(f.notices.at(-1)?.state, "failed");
    assert.match(f.notices.at(-1)?.label ?? "", /Fine errore/);
    const failure = f.review.entries().find(e => e.state === "error")!;
    assert.match(failure.output ?? "", /Fine errore$/);
    const details = reviewDetailLines(failure, "output", width, theme).map(row => plainText(row).replace(/^\s*\d*\s*│ /, ""));
    assert.equal(details.join("").replace(/\s/g, ""), failure.output!.replace(/\s/g, ""));
    for (const row of reviewDetailLines(failure, "output", width, theme)) assert.ok(terminalWidth(row) <= width);
  }
});

test("sink: fino a 100 righe il diff resta intero anche dopo altre operazioni", () => {
  for (const count of [20, 100, 101, 150]) {
    const f = fixture();
    const content = Array.from({ length: count }, (_, i) => `nuova-riga-${i + 1}`).join("\n");
    f.call("read"); f.result("read");
    f.call("edit", "edit_file", { path: "src/view.ts", old_string: "", new_string: content });
    f.result("edit", "modificato: src/view.ts");
    f.call("check"); f.result("check"); f.call("check2"); f.result("check2");
    f.send({ type: "done" });
    const visible = f.visible();
    assert.match(visible, new RegExp(`nuova-riga-${Math.min(count, 100)}\\b`));
    if (count <= 100) assert.doesNotMatch(visible, /altre \d+ righe/);
    else {
      assert.doesNotMatch(visible, /nuova-riga-101\b/);
      assert.match(visible, new RegExp(`altre ${count - 100} righe · Ctrl\\+O scegli file`));
    }
    const entry = f.review.entries().find(e => e.change)!;
    assert.match(reviewDetailLines(entry, "diff", 80, theme).join("\n"), new RegExp(`nuova-riga-${count}\\b`));
  }
});

test("sink: diff estesi a capo e scorciatoia restano nel viewport", () => {
  for (const width of [16, 32, 48, 80]) {
    const f = fixture(width);
    f.call("edit", "edit_file", { path: "src/view.ts", old_string: "",
      new_string: Array.from({ length: 101 }, () => "testo con 你好 e altre parole").join("\n") });
    f.result("edit", "modificato: src/view.ts");
    f.send({ type: "done" });
    assert.match(f.visible(), /Ctrl\+O/);
    for (const line of f.lines) assert.ok(terminalWidth(line) < width, `${width}: ${line}`);
  }
});


test("MCP transcript: Called block preserves arguments and compact result outside activity folds", () => {
  const h = fixture(100);
  h.call("m1", "mcp__dokploy-gobidgroup__api_call", { procedure: "application.one", method: "GET" });
  assert.match(h.visible(), /Esegue/);
  h.result("m1", '{"result":{"name":"gobidgroup"}}');
  h.call("read", "read_file", { path: "a.ts" });
  h.result("read", "ok");
  assert.match(h.visible(), /Eseguito\n\s+└ dokploy-gobidgroup · api call · application\.one · GET/);
  assert.doesNotMatch(h.visible(), /[{}]/);
  const kept = JSON.stringify(h.review.entries());
  assert.match(kept, /"procedure":"application\.one"/);
  assert.match(kept, /gobidgroup/);
});

test("sink: una modifica ha una sola intestazione con path e contatori", () => {
  const f = fixture(100);
  f.call("edit", "edit_file", { path: "src/view.ts", old_string: "prima\nresta", new_string: "dopo\nresta\nnuova" });
  f.result("edit", "modificato: src/view.ts");
  const visible = f.visible();
  assert.equal((visible.match(/modificato/gi) ?? []).length, 1);
  assert.doesNotMatch(visible, /Update\(/);
  assert.match(visible, /modificato src\/view\.ts\s+\+2 −1/);
  assert.match(visible, /- prima/);
  assert.match(visible, /\+ dopo/);
});

test("MCP transcript: parallel results retain identity and errors stay visible", () => {
  const h = fixture(100);
  h.call("m1", "server.first", { id: 1 });
  h.call("m2", "server.second", { id: 2 });
  h.result("m1", "first failed", true);
  h.result("m2", "second succeeded");
  assert.match(h.visible(), /Errore\n\s+└ server\.first\n\s+first failed/);
  assert.match(h.visible(), /Eseguito\n\s+└ server\.second\n\s+second succeeded/);
});

test("MCP transcript: interrupted call is not left Calling", () => {
  const h = fixture(80);
  h.call("m", "server.tool", {});
  h.send({ type: "done" });
  assert.match(h.visible(), /Fermato/);
  assert.doesNotMatch(h.visible(), /Esegue/);
});

test('native background launch receipts hide model-only monitor instructions in the visible transcript',()=>{
 const receipt='comando in background [shell134]: python -u benchmark.py\nContinua a girare. Limite background: 3600s. Leggi l\'output con bash_output id="shell134"; interrompilo con process_stop id="shell134".';
 for(const width of [30,80,180]){
  const f=fixture(width);f.call('native-bg','bash',{command:'python -u benchmark.py',background:true});f.result('native-bg',receipt);
  const visible=f.visible();assert.match(visible,/In esecuzione/);assert.doesNotMatch(visible,/shell134|bash_output|process_stop|interrompilo|Continua a girare/);
  assert.ok(commandOutput(receipt,theme,width).every(line=>terminalWidth(line)<width));
 }
 assert.match(plainText(commandOutput(receipt,theme,180).join('\n')),/limite 1 h/);
 assert.doesNotMatch(plainText(commandOutput(receipt.replace('Leggi', 'Quando termina, leggi'),theme,180).join('\n')),/bash_output|process_stop/);
 assert.match(plainText(commandOutput('Documented APIs: bash_output and process_stop',theme,180).join('\n')),/bash_output and process_stop/);
 assert.match(plainText(commandOutput(receipt,theme,1000,true).join('\n')),/interrompilo con process_stop/);
});

test('running shell snapshots stay out of every new chat turn, while completion and errors remain visible',()=>{
 for(let turn=0;turn<2;turn++){
  const f=fixture(180);
  for(let index=0;index<10;index++){f.call('poll-'+index,'bash_output',{id:'shell'+index,wait:false});f.result('poll-'+index,`shell${index} [running] long-command-${index}\nprogress ${turn}`);}
  assert.doesNotMatch(f.visible(),/Processo in background|long-command|progress/);
  f.call('done','bash_output',{id:'shell0'});f.result('done','shell0 [done · uscita 0] long-command-0\nFinal result');assert.match(f.visible(),/Concluso/);
  f.call('bad','bash_output',{id:'shell1'});f.result('bad','shell1 [failed · uscita 1] long-command-1\nFailure',true);assert.match(f.visible(),/Errore/);
 }
});

test('agent and shell notification payloads are internal while peer messages remain visible',()=>{
 const f=fixture(180),message={id:'notice',from:'owner',fromSession:'main',fromLabel:'shell',to:'owner',text:'[TALOS_BACKGROUND_EVENTS]\nPRIVATE_RUNTIME_DATA',sentAt:Date.now(),kind:'agent' as const};
 f.send({type:'workspace_message',message});assert.doesNotMatch(f.visible()+JSON.stringify(f.notices),/PRIVATE_RUNTIME_DATA|TALOS_BACKGROUND_EVENTS|sessione shell/);
 f.send({type:'workspace_message',message:{...message,id:'peer',kind:'peer',fromLabel:'other session',text:'An ordinary collaboration message'}});assert.match(f.notices.at(-1)?.label??'',/other session/);
});

test('repeated team checks collapse into one row while the launch and the messages stay readable',()=>{
 const f=fixture(140);
 for(const [id,name,input,output]of [
 ['engage','team_engage',{members:[{slug:'researcher',mandate:'Read the site'}]},'Squadra al lavoro: researcher'],
 ['wait1','team_report',{wait:true,timeout_s:60},'non hanno ancora finito dopo 60s'],
 ['wait2','team_report',{wait:true,timeout_s:60},'ESECUZIONE ATTIVITA CONCLUSA'],
 ['inbox','team_inbox',{},'researcher -> orchestratore: sito verificato']
 ] as const){f.call(id,name,input);f.result(id,output);}
 f.send({type:'done'});
 assert.equal(f.folds.length,1);assert.match(f.collapsed(),/(?:Segue il team|Following the team) · 2 (?:controlli|checks)/);
 assert.doesNotMatch(f.collapsed(),/non hanno ancora finito|timeout_s|team_/);
 assert.match(f.collapsed(),/Researcher/);assert.match(f.collapsed(),/sito verificato/);
});

test('team failures remain visible outside successful agent activity folds',()=>{
 const f=fixture(120);f.call('a','team_engage',{members:[]});f.result('a','Started');f.call('b','team_inbox',{});f.result('b','Nothing new');
 f.call('c','team_report',{});f.result('c','TEAM_FAILED',true);f.send({type:'done'});
 assert.match(f.collapsed(),/TEAM_FAILED/);assert.equal(f.folds.length,0);
});

test('resolve corrections and retries appear as gray discovery notices without contracts',()=>{
 const f=fixture(140);
 for(const [id,status,failed]of [['a','invalid_input',true],['b','stale_contract',true],['c','ready',false]] as const){
  f.call(id,'resolve',{names:['web_fetch']});f.result(id,JSON.stringify({status,detail:status==='ready'?'PRIVATE_SCHEMA_DETAIL':'Retry the selection'}),failed);
 }
 f.send({type:'done'});assert.equal(f.folds.length,0);
 assert.equal((f.visible().match(/Prepara gli strumenti · web|Getting the tools ready · web/g)??[]).length,3);
 assert.doesNotMatch(f.visible(),/non riuscita|Could not read|Not found or not readable|Non trovato o non leggibile|PRIVATE_SCHEMA_DETAIL|invalid_input/);assert.match(JSON.stringify(f.review.entries()),/PRIVATE_SCHEMA_DETAIL/);
 assert.equal(f.review.entries().filter(e=>e.state==='error').length,2);
});

test('discovery notices keep contracts in technical review, not the transcript', () => {
  const review = new ReviewStore();
  const input = new BottomInput({ review, promptText: () => ">", footerLines: () => [], hint: () => "",
    completion: () => null, onSubmit: async () => {}, onQuit: () => {}, verbosity: () => "high" });
  const probe = input as unknown as { active: boolean; render(): void; displayCols(): number;
    expandedTools: Set<string>; renderedLog(): readonly string[]; touchLog(): void };
  probe.active = true; probe.render = () => {}; probe.displayCols = () => 54;
  const sink = makeSink(theme, () => 54, process.cwd(), {}, input);
  const send = (event: AgentEvent) => { review.record(event); sink(event); };
  const output = JSON.stringify({ status: 'ready', contracts: [
    { name: 'memory_save', description: 'PRIVATE_MODEL_INSTRUCTIONS', inputSchema: { type: 'object' } }
  ] });
  send({ type: 'tool_call', call: { type: 'tool_call', id: 'schema', name: 'resolve', input: { capabilities: ['memory.save'] } } });
  send({ type: 'tool_result', result: { type: 'tool_result', callId: 'schema', output } });
  send({ type: 'done' });
  for (const expanded of [false, true]) {
    if (expanded) probe.expandedTools.add('schema');
    probe.touchLog();
    const text = plainText(probe.renderedLog().join('\n'));
    assert.match(text, /memoria|memory/);
    assert.doesNotMatch(text, /memory\.save/);
    assert.doesNotMatch(text, /PRIVATE_MODEL_INSTRUCTIONS|inputSchema|contracts/);
    assert.match(text, /Prepara gli strumenti|Getting the tools ready/);
  }
  assert.equal(review.toolEntry('schema')?.output, output);
  assert.match(plainText(reviewDetailLines(review.toolEntry('schema')!, 'output', 54, theme).join('\n')), /PRIVATE_MODEL_INSTRUCTIONS/);
});

test('consecutive memory operations collapse into one group with save/update/read/delete/error counts',()=>{
 const f=fixture(140);
 for(const [id,name,output,failed] of [
  ['a','memory_save','memoria creata: /private/note-a.md',false],
  ['b','memory_save','memoria aggiornata: /private/note-b.md',false],
  ['c','memory_read','PRIVATE_MEMORY_BODY',false],
  ['d','memory_delete','memoria cancellata',false],
  ['e','memory_save','corpo troppo lungo',true],
  ['f','memory_save','memoria creata: /private/note-f.md',false],
 ] as const){f.call(id,name,{name:'note-'+id});f.result(id,output,failed);}
 f.send({type:'done'});
 assert.equal(f.folds.length,1);const collapsed=f.collapsed();
 assert.match(collapsed,/Memorie|Memories/);assert.match(collapsed,/6 (?:operazioni|operations)/);
 assert.match(collapsed,/(?:salvate|saved): 2/);assert.match(collapsed,/(?:aggiornate|updated): 1/);
 assert.match(collapsed,/(?:lette|read): 1/);assert.match(collapsed,/(?:eliminate|deleted): 1/);assert.match(collapsed,/(?:errori|errors): 1/);
 assert.doesNotMatch(collapsed,/PRIVATE_MEMORY_BODY|\/private\/|memory_save/);
 assert.match(f.visible(),/PRIVATE_MEMORY_BODY|corpo troppo lungo/);
 assert.equal(f.review.entries().filter(entry=>entry.state==='error').length,1);
});
test('memory tools stay attached to their Memories header like extension tools',()=>{
 const f=fixture(78);
 f.call('m','memory_save',{name:'note'});
 const header=f.lines.findIndex(line=>/Memorie|Memories/.test(plainText(line)));
 assert.ok(header>=0);assert.match(plainText(f.lines[header+1]!),/^ ├─ (Memoria salvata|Memory saved) note/);
 f.result('m','memoria creata: /private/note.md');
 assert.match(f.visible(),/│  └/);f.send({type:'done'});
});
test('memory batches split at assistant text and unrelated tools without swallowing surrounding transcript',()=>{
 const f=fixture(120);
 for(const id of ['a','b']){f.call(id,'memory_save',{name:id});f.result(id,'memoria creata');}
 f.send({type:'text',delta:'Importazione completata.'});
 for(const id of ['c','d']){f.call(id,'memory_save',{name:id});f.result(id,'memoria aggiornata');}
 f.call('other','edit_file',{path:'file.ts'});f.result('other','changed');f.send({type:'done'});
 assert.equal(f.folds.length,2);assert.match(f.collapsed(),/Importazione completata/);assert.match(f.collapsed(),/file.ts/);
});

test('worker and main usage footers show numeric context and quota without ASCII progress hashes',()=>{
 const state=new SessionUsageState(new CostTracker()),now=Date.now();
 state.limits.set('claude-code',{providerId:'claude-code',capturedAt:now,windows:[
  {id:'5h',label:'Limite 5 ore',utilization:0.45,resetAt:now+35*60000},
  {id:'7d',label:'Settimanale',utilization:0.28,resetAt:now+4*86400000},
 ]});
 for(const width of [40,80,160]){
  const rows=buildUsageFooter({model:'claude-code/claude-fable-5-2',cwd:'/test',width,effort:'medium',contextTokens:21400,contextWindow:1_000_000,contextArchive:[]},theme,state,'claude-code');
  const visible=plainText(rows.join('\n'));assert.doesNotMatch(visible,/#|---/);assert.match(visible,/2%/);
  if(width>=80){assert.match(visible,/55%/);assert.match(visible,/72%/);}
  for(const row of rows)assert.ok(terminalWidth(row)<width);
 }
});

test('interrupted ask_user hides internal model instructions in direct and execute transcripts',()=>{
 const output="La richiesta e' stata interrotta. L'informazione necessaria resta mancante: non inventare una risposta e non eseguire il lavoro che ne dipende. Prosegui con il lavoro indipendente e segnala cosa resta da chiarire. L'assenza di risposta non e' un consenso.";
 for(const name of ['ask_user','execute'] as const){
  const f=fixture(160);f.call('question',name,name==='ask_user'?{question:'Confermi?'}:{mode:'call',revision:'current',tool:'ask_user',args:{question:'Confermi?'}});f.result('question',output,true);f.send({type:'done'});
  assert.match(f.visible(),/Richiesta interrotta|Request interrupted/);assert.doesNotMatch(f.visible(),/non inventare|lavoro indipendente|assenza di risposta/);
  assert.match(JSON.stringify(f.review.entries()),/non inventare una risposta/);
 }
});

test('reasoning has a separate compact fold and the final answer stays outside it',()=>{
 const f=fixture();f.send({type:'turn_start',turn:1});f.send({type:'reasoning',delta:'Compare both implementations.\nCheck cancellation.'});
 f.send({type:'text',delta:'FINAL_ANSWER'});f.send({type:'done'});
 assert.equal(f.folds.length,1);assert.match(f.collapsed(),/Ragionamento|Thinking/);assert.match(f.collapsed(),/FINAL_ANSWER/);assert.match(f.visible(),/Check cancellation/);
 const fold=f.folds[0]!;assert.doesNotMatch(f.lines.slice(fold.start,fold.end).join('\n'),/FINAL_ANSWER/);
});

test("expired provider sign-in shows recovery actions without raw token error details", () => {
  const f = fixture(72);
  f.send({ type: "error", providerId: "claude-code", message: "HTTP 401 Unauthorized SECRET_FIXTURE" });
  const view = f.visible() + f.notices.map(notice => notice.label ?? "").join("\n");
  assert.match(view, /Claude Code/);
  assert.match(view, /\/login/);
  assert.match(view, /\/models/);
  assert.doesNotMatch(view, /SECRET_FIXTURE/);
});

test("created and edited files show four physical diff rows with expandable remaining details", () => {
  for (const name of ["write_file", "edit_file"]) {
    const f = fixture(80);
    const content = Array.from({ length: 20 }, (_, i) => `preview-line-${i + 1}`).join("\n");
    f.call("file-preview", name, name === "write_file"
      ? { path: "/tmp/talos-test-diff-preview-unwritten", content }
      : { path: "src/view.ts", old_string: "", new_string: content });
    f.result("file-preview", name === "write_file" ? "scritto: file" : "modificato: file");
    assert.match(f.collapsed(), /preview-line-4\b/);
    assert.doesNotMatch(f.collapsed(), /preview-line-5\b/);
    assert.match(f.collapsed(), /▸ (?:altre 16 righe|16 more lines)/);
    assert.match(f.visible(), /preview-line-20\b/);
    assert.ok(f.folds.some(fold => fold.end - fold.start === 16));
  }
});

test("edit failures show only the factual error in chat and retain model guidance in review", () => {
  for (const wrapped of [false, true]) {
    const f = fixture(120);
    const input = { path: "src/file.ts", old_string: "missing", new_string: "next" };
    const output = "edits[5]: errore: old_string non trovata. Verifica di aver copiato il testo ESATTO dal file (inclusa l'indentazione). Questo tool tollera gia' CRLF/LF e spazi a fine riga.";
    f.call("bad-edit", wrapped ? "execute" : "edit_file", wrapped ? { mode: "call", tool: "edit_file", args: input } : input);
    f.result("bad-edit", output, true);
    assert.match(f.visible(), /edits\[5\]/);
    assert.match(f.visible(), /(?:nessuna modifica applicata|no changes applied)/);
    assert.doesNotMatch(f.visible(), /Verifica|ESATTO|Questo tool/);
    assert.equal(f.review.toolEntry("bad-edit")?.output, output);
  }
});


test("public edit states retain the cause while unrelated tool output remains verbatim", () => {
  const call = { type: "tool_call" as const, id: "edit", name: "edit_file", input: {} };
  for (const reason of [
    "errore: old_string presente 3 volte (ignorando CRLF/LF), deve essere unica",
    "errore: old_string non applicabile a questo file di segreti (per cambiare un valore che non conosci chiedi all'utente)",
    "errore: il file contiene byte NUL (binario o corrotto): edit_file lavora solo su testo. Risana il file rimuovendo i NUL.",
  ]) {
    const result = userQuestionOutput(call, { output: reason });
    assert.doesNotMatch(result, /deve essere|chiedi all'utente|Risana/);
  }
  const raw = "errore: old_string non trovata. Verifica di aver copiato il testo ESATTO dal file";
  assert.equal(userQuestionOutput({ ...call, name: "bash" }, { output: raw }), raw);
});

test("expanded shell cards hide native background instructions while review retains the original receipt", () => {
  const review = new ReviewStore(); review.begin("background receipt");
  const input = new BottomInput({ review, promptText: () => ">", footerLines: () => [], hint: () => "", completion: () => null,
    onSubmit: async () => {}, onQuit: () => {} });
  const probe = input as unknown as { active: boolean; render(): void; renderedLog(): readonly string[]; expandedTools: Set<string>; touchLog(): void };
  probe.active = true; probe.render = () => {};
  const sink = makeSink(theme, () => 160, process.cwd(), {}, input);
  const command = "python probe.py", receipt = 'comando in background [shell12]: python probe.py\nContinua a girare. Limite background: 1700s. Quando termina, leggi l\'output con bash_output id="shell12"; interrompilo con process_stop id="shell12".';
  const events: AgentEvent[] = [
    { type: "tool_call", call: { type: "tool_call", id: "bg-receipt", name: "bash", input: { command, background: true } } },
    { type: "tool_result", result: { type: "tool_result", callId: "bg-receipt", output: receipt } },
  ];
  try {
    for (const event of events) { review.record(event); sink(event); }
    probe.expandedTools.add("bg-receipt"); probe.touchLog();
    const text = plainText(probe.renderedLog().join("\n"));
    assert.match(text, /1700 s/);
    assert.doesNotMatch(text, /shell12|Continua a girare|Quando termina|bash_output|process_stop|interrompilo/);
    assert.equal(review.toolEntry("bg-receipt")?.output, receipt);
    const wrapped = { type: "tool_call" as const, id: "wrapped-bg", name: "execute", input: { mode: "call", tool: "bash", args: { command } } };
    assert.doesNotMatch(userQuestionOutput(wrapped, { output: receipt }), /bash_output|process_stop/);
  } finally { sink.close(); input.setStatus(null); probe.active = false; }
});

for (const replay of [false, true]) test(`extension tool calls group through their live owner inventory (replay=${replay})`, async () => {
 const tools = new ToolRegistry(), host = new ExtensionHost(tools, process.cwd());
 const f = fixture(78, name => host.toolOwner(name), replay);
 await host.setBundle("portal-tools.mjs", api => {
  for (const name of ["custom_visit", "custom_capture"]) api.registerTool({name,description:"Portal tool",schema:{type:"object"},handler:async()=>"ok"});
 });
 for (let index=0;index<3;index++) {
  f.call(`ext-${index}`,index===1?"custom_capture":"custom_visit",{url:"https://example.test"});
  f.result(`ext-${index}`,`DETAIL_${index}\n`+Array.from({length:20},(_,i)=>`row ${i}`).join("\n"));
 }
 f.send({type:"done"});
 assert.equal(f.folds.length,1);
 assert.match(f.collapsed(),/portal-tools.*3 (?:operazioni|operations)/);
 assert.doesNotMatch(f.collapsed(),/DETAIL_/);
 assert.match(f.visible(),/DETAIL_0/);
 assert.match(JSON.stringify(f.review.entries()),/DETAIL_2/);
 await host.setBundle("portal-tools.mjs",null);
});

test("extension groups separate owners and narration, and keep tool failures visible",()=>{
 const owners:Record<string,string>={custom_one:"one.mjs",custom_two:"two.mjs"};
 const f=fixture(78,name=>owners[name]);
 for(const id of ["a","b"]){f.call(id,"custom_one",{});f.result(id,"ok");}
 f.call("c","custom_two",{});f.result("c","ok");
 f.call("d","custom_two",{});f.result("d","ok");
 assert.equal(f.folds.length,2);
 assert.match(f.collapsed(),/one.*2 (?:operazioni|operations)/);assert.match(f.collapsed(),/two.*2 (?:operazioni|operations)/);
 f.send({type:"text",delta:"Visible progress"});
 f.call("e","custom_two",{});f.result("e","EXTENSION_FAILED",true);
 f.send({type:"done"});
 assert.match(f.collapsed(),/Visible progress/);assert.match(f.collapsed(),/EXTENSION_FAILED/);
});

test('legacy timeout instructions stay out of collapsed and expanded command output while review retains the diagnostic',()=>{
 const f=fixture(78);
 const output="errore: comando interrotto dopo 900s (timeout). Per un comando lungo, lascialo girare e premi Ctrl+B per metterlo in background.";
 f.call('timeout','bash',{command:'long-check'});f.result('timeout',output,true);f.send({type:'done'});
 assert.match(f.visible(),/900.*timeout/);assert.doesNotMatch(f.visible(),/premi Ctrl\+B|lascialo girare/);
 assert.match(JSON.stringify(f.review.entries()),/premi Ctrl\+B/);
 assert.doesNotMatch(userQuestionOutput({type:'tool_call',id:'timeout',name:'bash',input:{}},{output,isError:true}),/premi Ctrl\+B/);
});

for (const replay of [false, true]) test(`Page calls share an expandable exploration group (replay=${replay})`, () => {
 const f = fixture(78, undefined, replay);
 for (let i = 0; i < 4; i++) {
  f.call(`page-${i}`, "output_page", {id:"tr15",query:`query ${i}`,limit:1500});
  f.result(`page-${i}`, `PAGE_DETAIL_${i}\n` + "matched output\n".repeat(12));
 }
 f.send({type:"done"});
 assert.equal(f.folds.length, 1);
 assert.match(f.collapsed(), /4 (?:operazioni|operations)/);
 assert.doesNotMatch(f.collapsed(), /PAGE_DETAIL_/);
 assert.match(f.visible(), /13 (?:righe|lines)/);
 assert.match(JSON.stringify(f.review.entries()), /PAGE_DETAIL_3/);
 assert.match(JSON.stringify(f.review.entries()), /query 3/);
});

test("Page grouping ends at narration and leaves failures visible", () => {
 const f = fixture(78);
 for (const id of ["a", "b"]) { f.call(id,"output_page",{id:"tr15",query:id}); f.result(id,"matched"); }
 f.send({type:"text",delta:"Checking another result"});
 f.call("bad","output_page",{id:"missing"}); f.result("bad","PAGE_FAILED",true);
 f.send({type:"done"});
 assert.match(f.collapsed(), /2 (?:operazioni|operations)/);
 assert.match(f.collapsed(), /Checking another result/);
 assert.match(f.collapsed(), /PAGE_FAILED/);
});

test("vault dotenv writes never capture old plaintext secrets as diff or review changes",t=>{
 const root=mkdtempSync(join(tmpdir(),"vault-diff-")),path=join(root,".env"),secret="existing-secret-that-must-not-be-displayed";
 t.after(()=>rmSync(root,{recursive:true,force:true}));writeFileSync(path,`API_TOKEN=${secret}\n`);
 const f=fixture(78);
 f.call("vault-export","write_file",{path,vault_env:{API_TOKEN:"API_TOKEN"}});
 f.result("vault-export","scritto: .env · Vault: API_TOKEN (valori nascosti)");f.send({type:"done"});
 assert.match(f.visible(),/API_TOKEN/);
 assert.doesNotMatch(f.visible(),/deleted|eliminato/);
 assert.match(JSON.stringify(f.review.entries()),/vault_env/);
 assert.ok(!f.visible().includes(secret));assert.ok(!JSON.stringify(f.review.entries()).includes(secret));
});

for(const replay of [false,true])test(`one extension tool stays attached while running and collapses with its owner (replay=${replay})`,()=>{
 const f=fixture(78,name=>name==="perito_schermata"?"occhio-perito.mjs":undefined,replay);
 f.call("shot","perito_schermata",{url:"http://localhost:3400/"});
 const header=f.lines.findIndex(line=>plainText(line).includes("occhio-perito"));
 assert.ok(header>=0);assert.match(plainText(f.lines[header+1]!),/^ ├─ Perito schermata/);
 assert.match(f.visible(),/1 (?:operazione|operation) · (?:in corso|running)/);
 f.result("shot","SCREENSHOT_RESULT\nCaptured page");
 assert.match(f.visible(),/│  └/);assert.equal(f.folds.length,1);
 assert.match(f.collapsed(),/occhio-perito.*1 (?:operazione|operation)/);
 assert.doesNotMatch(f.collapsed(),/SCREENSHOT_RESULT/);
 assert.match(JSON.stringify(f.review.entries()),/SCREENSHOT_RESULT/);
 f.send({type:"done"});
});

test("parallel extension calls count pending operations and leave failures attached and visible",()=>{
 const f=fixture(48,name=>name.startsWith("ext_")?"browser.mjs":undefined);
 for(const id of ["a","b","c"])f.call(id,"ext_"+id,{query:"test"});
 assert.match(f.visible(),/3 (?:operazioni|operations).*in corso|3 operations.*running/);
 f.result("a","ok");f.result("b","ok");f.result("c","EXTENSION_FAILED",true);f.send({type:"done"});
 assert.match(f.collapsed(),/EXTENSION_FAILED/);assert.match(f.visible(),/│  └ ×/);
 for(const row of f.lines)assert.ok(terminalWidth(row)<48);
});
