import assert from "node:assert/strict";
import { test } from "node:test";
import { commandLabel, commandPhrase } from "../src/tui/command-title.js";
import { getLanguage, setLanguage } from "../src/tui/i18n.js";
import { readableFailure } from "../src/tui/readable-tool-presentation.js";
import { toolArg, toolLabel } from "../src/tui/tool-presentation.js";
import { entryLabel, toolHeadline } from "../src/tui/tool-result-summary.js";

const call = (name: string, input: Record<string, unknown> = {}) => ({ type: "tool_call" as const, id: "c", name, input });

function inItalian(check: () => void): void {
  const original = getLanguage();
  try { setLanguage("it"); check(); } finally { setLanguage(original); }
}

test("a command says what it does; only short simple ones stay as typed", () => inItalian(() => {
  assert.equal(commandLabel("git status"), "Bash  git status");
  assert.equal(commandLabel("npm run build", "Compila il progetto"), "Compila il progetto");
  assert.equal(commandLabel("sed -n 1,20p src/tui/repl.ts"), "Legge repl.ts");
  assert.match(commandLabel("rg -n 'colore' src | head; git push origin develop; ls test"), / · [a-zà-ù]/);
  assert.doesNotMatch(commandLabel("rg -n 'colore' src | head; git push origin develop; ls test"), /rg|\||;/);
  assert.equal(commandPhrase("bun test"), null);
}));

test("internal failures are explained instead of shown as codes", () => inItalian(() => {
  const explain = (name: string, output: string) => readableFailure(call(name), output);
  assert.equal(explain("bash", JSON.stringify({ status: "stale_contract", detail: "Resolve the needed contracts" })), "Non eseguito: lo strumento è cambiato nel frattempo");
  assert.equal(explain("grep", JSON.stringify({ status: "invalid_input", detail: "x" })), "Non eseguito: la richiesta del modello era scritta male");
  assert.equal(explain("write_file", "da rifare: JSON degli argomenti non valido (5204 caratteri)"), "Non eseguito: la richiesta del modello è arrivata incompleta");
  assert.equal(explain("read_file", "errore lettura: ENOENT: no such file or directory, stat 'a.png'"), "Non trovato: il file o la cartella non esiste");
  assert.equal(explain("bash_output", "task non trovato: shell7"), "Comando non più disponibile");
  assert.equal(explain("bash", "eccezione: programma interrotto"), "Interrotto");
  assert.equal(explain("bash", "comando interrotto"), "Interrotto");
  assert.match(explain("computer_snapshot", 'eccezione: #< CLIXML <Objs><S S="Error">Accesso negato</S></Objs>') ?? "", /^Accesso negato$/);
}));

test("a command's own error output is never rewritten", () => inItalian(() => {
  for (const output of ["cat: x: No such file or directory", "Error: ENOENT: open 'x'\n    at main", "3 test falliti", '{"status":"rosso","exitCode":1}'])
    assert.doesNotMatch(readableFailure(call("bash"), output) ?? "", /Non trovato|Non eseguito|non disponibile/);
}));

test("no tool shows raw input, not even unknown ones or MCP servers", () => inItalian(() => {
  const row = (name: string, input: Record<string, unknown>) => `${toolLabel(name)} ${toolArg(call(name, input))}`.trim();
  assert.equal(row("web_search", { query: "bun release" }), "Cerca sul web “bun release”");
  assert.equal(row("gobidgroup_mark", { task: "t01", status: "completed", next: "T02" }), "Attività T01 completata · poi T02");
  assert.equal(row("grep", { pattern: "focus", path: "/a/b/src" }), "Cerca “focus” in src");
  assert.equal(row("mcp__dokploy__compose_deploy", { server: "web-01", composeId: "YYG2", api_key: "PRIVATO" }), "dokploy · compose deploy web-01");
  assert.equal(row("check_page", { url: "http://localhost/", options: { depth: 2 } }), "Check page http://localhost/ · 2");
  assert.equal(row("execute", {}), "Operazione");
  for (const name of ["vault_request", "process_run", "image_generate", "tool_invoke", "session_actions", "ask_user", "strumento_nuovo"])
    assert.doesNotMatch(row(name, { name: "X", argv: ["sh", "-c", "ls src"], args: { a: 1 }, nested: { deep: { value: 1 } } }), /[{}]|_/);
}));

test("outcomes are short sentences, never JSON", () => inItalian(() => {
  const outcome = (name: string, output: string, input: Record<string, unknown> = {}) => toolHeadline(call(name, input), output, false);
  assert.equal(outcome("read_file", "a\nb\nc"), "3 righe");
  assert.equal(outcome("grep", "5 righe:\nsrc/a.ts:1: x"), "5 risultati");
  assert.equal(outcome("grep", "nessuna corrispondenza per: x"), "Nessun risultato");
  assert.equal(outcome("vault_request", '{"status":"saved","name":"CHIAVE"}'), "Salvato, il valore resta nascosto");
  assert.equal(outcome("process_monitor", JSON.stringify({ processes: [{ status: "running" }, { status: "done" }] })), "2 comandi · 1 in corso");
  assert.equal(outcome("gobidgroup_mark", "[lista] T01 0x0001 -> running (Correggere i testi)"), "Correggere i testi");
  assert.equal(outcome("strumento_nuovo", '{"id":"abc","ok":true}'), "Fatto");
  assert.equal(outcome("bash", ""), "Fatto, nessun testo");
  assert.equal(outcome("bash", "riga vera del comando"), null);
  assert.equal(entryLabel(call("memory_save", { title: "Nota" }), "errore: corpo vuoto", true), "Memoria Nota");
}));
