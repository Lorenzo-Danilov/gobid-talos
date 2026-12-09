import { test } from "node:test";
import assert from "node:assert/strict";
import { modelCompleteAnswer, modelCompleteArg, modelCompleteDetails, modelCompleteModel } from "../src/tui/model-complete-presentation.js";
import { toolArg, toolLabel } from "../src/tui/tool-presentation.js";
import { setLanguage } from "../src/tui/i18n.js";

const input = { prompt: "Pagina: https://raw.githubusercontent.com/org/repo/dev/src/updater.ts\n\n<pagina>\nPRIVATE-PAGE\n</pagina>\n\nRichiesta: Come aggiorna?", model: "haiku", max_tokens: 2048 };
const output = JSON.stringify({ isAnswered: true, text: "Usa il gestore installato.\nSeconda riga.", model: "claude-code/claude-haiku-5-5", usage: { input_tokens: 1200, output_tokens: 80 }, truncated: false });

test("the model row names the model that answered and the page site, never the raw JSON", () => {
  setLanguage("it");
  assert.equal(toolLabel("model_complete"), "Modello");
  assert.equal(toolArg({ type: "tool_call", id: "m", name: "model_complete", input }), "haiku · raw.githubusercontent.com/org/repo/dev/src/updater.ts");
  assert.equal(modelCompleteArg(input, output), "claude-code/claude-haiku-5-5 · raw.githubusercontent.com/org/repo/dev/src/updater.ts");
  assert.equal(modelCompleteModel({ prompt: "x" }), "modello della sessione");
  assert.equal(modelCompleteArg({ prompt: "Classifica questo comando" }), "modello della sessione · Classifica questo comando");
  assert.doesNotMatch(modelCompleteArg(input, output), /prompt|\{/);
});

test("details show model, page, request, tokens and the full answer without the page body", () => {
  setLanguage("it");
  const details = modelCompleteDetails(input, output, false);
  assert.equal(details, ["Modello: claude-code/claude-haiku-5-5", "Pagina: https://raw.githubusercontent.com/org/repo/dev/src/updater.ts",
    "Richiesta: Come aggiorna?", "Token: 1200 in · 80 out", "", "Risposta:", "Usa il gestore installato.\nSeconda riga."].join("\n"));
  assert.doesNotMatch(details, /PRIVATE-PAGE|isAnswered/);
  assert.match(modelCompleteDetails(input, undefined, false), /^Modello: haiku\n/);
});

test("the collapsed preview is the answer, and failures stay readable", () => {
  setLanguage("it");
  assert.equal(modelCompleteAnswer(output, false), "Usa il gestore installato.\nSeconda riga.");
  assert.match(modelCompleteAnswer(JSON.stringify({ isAnswered: false, reason: "api-error", model: "x" }), false), /Nessuna risposta.*api-error/);
  assert.equal(modelCompleteAnswer("Richiesta modello non autorizzata", true), "Richiesta modello non autorizzata");
  setLanguage("en");
  assert.match(modelCompleteDetails(input, output, false), /^Model: .*\nPage: .*\nRequest: .*\nTokens: 1200 in · 80 out\n\nAnswer:/);
  setLanguage("it");
});

test("terminal control sequences and line breaks never reach the model row", () => {
  const hostile = { prompt: "Pagina: https://evil.example/\u001b[2J\u0007x\n\nRichiesta: ok", model: "haiku\u001b]0;pwned\u0007" };
  const arg = modelCompleteArg(hostile, JSON.stringify({ isAnswered: true, text: "t", model: "a\nb\u009b31m" }));
  assert.doesNotMatch(arg, /[\u0000-\u001f\u007f-\u009f]/);
  assert.match(arg, /^a b/);
  assert.doesNotMatch(modelCompleteArg({ prompt: "Richiesta: riga\u001b[31m rossa\r\nseconda" }), /[\u0000-\u001f]/);
});
