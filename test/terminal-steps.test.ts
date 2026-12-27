import { test } from "node:test";
import assert from "node:assert/strict";
import { getLanguage, setLanguage } from "../src/tui/i18n.js";
import { joinTerminals, lastScreenRow, terminalName, terminalOf, terminalStep } from "../src/tui/terminal-steps.js";

const screen = (rows: string, size = "80x24, cursore alla riga 1, colonna 1", state = "in corso"): string => `shell1 [${state}] bash\n${size}\n\n${rows}`;
const typed = (input: Record<string, unknown>, output = "") => ({ tool: "terminal_write", input: { id: "shell1", ...input }, output, state: "ok" });

test("the last useful row of the screen is told, never an empty prompt", () => {
  assert.equal(lastScreenRow(screen("bash-5.3$ echo ciao\nciao\nbash-5.3$")), "ciao");
  assert.equal(lastScreenRow(screen("io@pc:~/lavoro$ ")), "");
  assert.equal(lastScreenRow(screen("Scaricato 100%")), "Scaricato 100%"); assert.equal(lastScreenRow(screen("100%")), "100%");
  assert.equal(lastScreenRow(screen("Menu", "80x24, cursore alla riga 1, colonna 1, programma a schermo intero")), "");
});

test("without a readable screen the last thing typed is told, and a closed terminal says so", () => {
  const language = getLanguage(); setLanguage("it");
  try {
    const read = { tool: "terminal_read", input: { id: "shell1" }, output: screen(""), state: "ok" };
    assert.equal(terminalStep([typed({ text: "uno" }), typed({ text: "due" }), read]), "scritto “due”");
    assert.equal(terminalStep([read]), "");
    assert.equal(terminalStep([typed({ text: "exit" }, screen("", undefined, "chiuso, uscita 0"))]), "chiuso");
    assert.equal(terminalStep([typed({ text: "uno" }), { tool: "terminal_close", input: { id: "shell1" }, output: "terminale shell1 chiuso", state: "ok" }]), "chiuso");
  } finally { setLanguage(language); }
});

test("a terminal is recognised also inside a direct call and is named after its purpose", () => {
  const language = getLanguage(); setLanguage("it");
  try {
    const opening = { tool: "execute", input: { mode: "call", tool: "terminal_open", args: { command: "bash", description: "Prova del saluto" } }, output: screen(""), state: "ok" };
    const other = { tool: "bash", input: { command: "ls" }, state: "ok" };
    assert.equal(terminalOf(opening), "shell1"); assert.equal(terminalOf(other), ""); assert.equal(terminalOf({ ...opening, state: "error" }), "");
    assert.equal(terminalName(opening), "Terminale Prova del saluto"); assert.equal(terminalName(undefined), "Terminale");
    assert.deepEqual(joinTerminals([opening, typed({ text: "a" }), other, typed({ text: "b" })]).map(item => item.terminal), ["shell1", "", "shell1"]);
  } finally { setLanguage(language); }
});
