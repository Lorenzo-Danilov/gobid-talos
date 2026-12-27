import { test } from "node:test";
import assert from "node:assert/strict";
import { setLanguage } from "../src/tui/i18n.js";
import { callActivity } from "../src/tui/live-activity.js";
import { commandFailure, commandOutcome, LiveOutcomes } from "../src/tui/live-outcome.js";
import { programSteps } from "../src/tui/program-presentation.js";
import { commandTitle } from "../src/tui/transcript-verbosity.js";

setLanguage("it");
const names = (code: string): string[] => programSteps(code).map(step => step.text);
const program = (code: string) => ({ tool: "execute", input: { mode: "program", code }, state: "ok" });

test("a program is told by the files it touches and by what its commands do", () => {
  assert.deepEqual(names('const R="/casa/"; await tools.write_file({path:R+"src/nuovo.ts",content:d.a}); await tools.edit_file({path:`${R}src/vecchio.ts`,edits:[]}); await tools.bash({command:`cd ${R}; npm run typecheck`});'),
    ["Scrive nuovo.ts", "Modifica vecchio.ts", "Controlla i tipi"]);
  assert.deepEqual(names('await tools.edit_file({path:"a.ts"}); await tools.edit_file({path:"b.ts"}); await tools.edit_file({path:"b.ts"});'), ["Modifica a.ts e b.ts"]);
  assert.deepEqual(names('for (const f of []) {} await tools.edit_file({path:"a.ts"}); await tools.edit_file({path:"b.ts"}); await tools.edit_file({path:"c.ts"});'), ["Modifica a.ts e altri 2"]);
});

test("a script written and run at once is told once, unknown names stay generic", () => {
  assert.deepEqual(names('await tools.write_file({path:S+"prova.py",content:d.p}); await tools.bash({command:"python3 prova.py"});'), ["Scrive ed esegue prova.py"]);
  assert.deepEqual(names("await tools.write_file({path:d.path}); await tools.bash({command:d.run});"), ["Scrive", "Comandi"]);
  assert.deepEqual(names('await tools.write_file({path:`${S}/${n}`});'), ["Scrive"]);
  assert.deepEqual(names('await tools.edit_file({path:"a.ts"}); await tools.bash({command:"npm test",description:"Prova tutto"});'), ["Prova tutto", "Modifica a.ts"]);
});

test("a long title keeps whole steps and counts the others", () => {
  const item = program('await tools.write_file({path:"primo-file-lungo.ts"}); await tools.edit_file({path:"secondo-file-lungo.ts"}); await tools.bash({command:"npm run typecheck"});');
  assert.equal(commandTitle(item).trim(), "Scrive primo-file-lungo.ts, modifica secondo-file-lungo.ts, controlla i tipi");
  assert.equal(commandTitle(item, 64).trim(), "Scrive primo-file-lungo.ts, modifica secondo-file-lungo.ts +1");
  assert.equal(commandTitle(item, 10).trim(), "Scrive primo-file-lungo.ts +2");
});

test("the status line names the program instead of saying that one is running", () => {
  const activity = (code: string) => callActivity({ id: "p", name: "execute", input: { mode: "program", code } });
  assert.equal(activity('await tools.edit_file({path:"src/tui/a.ts"});'), "Modifica a.ts");
  assert.equal(activity("await tools.bash({command:d.run});"), "Esegue un programma");
});

test("an outcome is shown only when it says something", () => {
  assert.equal(commandOutcome("→ === prima parte\nconst a = 1;\nconst b = 2;\n(tool usati: bash)"), "");
  assert.equal(commandOutcome("v24.1.0\n[output integrale: output_page id=\"tr1\"]"), "v24.1.0");
  assert.equal(commandOutcome("x".repeat(90)), ""); assert.equal(commandOutcome("---"), "");
  assert.equal(commandOutcome(" 12 pass\n 0 fail\nRan 12 tests"), "12 test superati"); assert.equal(commandOutcome("uno uscita 0  7 pass 0 fail\ndue uscita 1  3 pass 2 fail"), "test falliti: 2 su 12");
  assert.equal(commandOutcome("# pass 1\n# fail 0"), "1 test superato"); assert.equal(commandOutcome("===== 1 failed, 4 passed in 0.2s ====="), "test falliti: 1 su 5");
});

test("a failed command says why, or at least how it ended", () => {
  const why = (output: string, name = "bash") => commandFailure({ name, input: {} }, output);
  assert.equal(why("0\nls: cannot access 'x': No such file or directory\n(uscita 2)"), "ls: cannot access 'x': No such file or directory");
  assert.equal(why("/bin/sh: 1: Syntax error: word unexpected (expecting \")\")\n(uscita 2)"), "Syntax error: word unexpected (expecting \")\")");
  assert.equal(why("Traceback (most recent call last):\n  File \"a.py\"\nValueError: numero errato\n(uscita 1)"), "ValueError: numero errato");
  assert.equal(why(" 3 pass\n 2 fail\n(uscita 1)"), "test falliti: 2 su 5"); assert.equal(why("tailscaled 18384\n---\n(uscita 1)"), "uscita 1");
  assert.equal(why("const text = 'error: finto';\n" + "riga\n".repeat(12) + "(uscita 1)"), "uscita 1");
  assert.equal(why("No such file or directory", "read_file"), ""); assert.equal(why(""), "");
  assert.equal(commandFailure({ name: "execute", input: { mode: "call", tool: "bash", args: {} } }, "(uscita 7)"), "uscita 7");
});

test("outcomes keep the words a tool already has and follow a changed output", () => {
  const outcomes = new LiveOutcomes(), read = { name: "read_file", input: { path: "a.ts" } }, bash = { name: "bash", input: { command: "npm test" } };
  assert.match(outcomes.of("r", read, "uno\ndue\ntre"), /3 righe/);
  assert.equal(outcomes.of("b", bash, "uno\ndue"), ""); assert.equal(outcomes.of("b", bash, "uno\ndue\n 4 pass"), "4 test superati");
});
