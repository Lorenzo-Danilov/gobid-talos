import { test } from "node:test";
import assert from "node:assert/strict";
import { programCode, programErrorText, programTitle, programToolNames } from "../src/tui/program-presentation.js";
import { userQuestionOutput } from "../src/tui/live-output.js";
import { setLanguage } from "../src/tui/i18n.js";

const failure = [
  "errore programma: Error: errore: old_string non trovata. Verifica di aver copiato il testo ESATTO dal file (inclusa l'indentazione).",
  "    at <anonymous> (/tmp/talos-program-kernel/kernel-53e74280e7c5.cjs:143:42)",
  "    at emit (node:events:100:22)",
  "(il kernel e' vivo: `state` e le variabili globali sono conservati, correggi e riesegui)",
  "(tool usati: edit_file×2)",
].join("\n");

test("a program is titled by the tools it calls, not by its first line of code", () => {
  setLanguage("en");
  const code = "const d=tools.$data, out=[];\nout.push(await tools.edit_file({path:'a'}));\nout.push(await tools.bash({command:'ls'}));\nawait tools.$result(\"read_file\",{path:'b'});";
  assert.deepEqual(programToolNames(code), ["edit_file", "bash", "read_file"]);
  assert.equal(programTitle(code), "Edits a · List files · Reads");
  assert.equal(programTitle("const x = 1;\nreturn x;"), "JavaScript · 2 lines");
  assert.equal(programTitle("await tools.bash({ description: \"Conta i file\", command: \"ls | wc -l\" });"), "Conta i file");
  assert.equal(programCode({ name: "execute", input: { mode: "program", code } }), code);
  assert.equal(programCode({ name: "execute", input: { mode: "call", tool: "bash" } }), undefined);
});

test("a failed program shows a plain message without prefixes, stack or kernel notes", () => {
  setLanguage("en");
  assert.equal(programErrorText(failure), "Text to replace not found; no changes applied.");
  assert.equal(programErrorText("errore programma: TypeError: x is not a function\n    at run (k.cjs:1:1)"), "TypeError: x is not a function");
  assert.equal(programErrorText("", { error: "Error: errore: comando negato dall'utente" }), "comando negato dall'utente");
  const call = { type: "tool_call" as const, id: "c", name: "execute", input: { mode: "program", code: "await tools.edit_file({})" } };
  assert.equal(userQuestionOutput(call, { output: failure, isError: true }), "Text to replace not found; no changes applied.");
  assert.equal(userQuestionOutput(call, { output: "→ ok", isError: false }), "→ ok");
  setLanguage("it");
  assert.equal(programErrorText(failure), "Testo da sostituire non trovato; nessuna modifica applicata.");
});
