import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_UI } from "../src/core/config.js";
import { Session } from "../src/core/session.js";
import type { Message } from "../src/core/types.js";
import { makeTheme } from "../src/tui/branding.js";
import { resumeReplay } from "../src/tui/session-replay.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";
import { dividedNote, proseSentences, renderWorkNote } from "../src/tui/work-note.js";

test("a long note has one sentence per row and the first one stands out", () => {
  assert.equal(dividedNote("Parto dalla cartella. Poi leggo `src/a.ts` e lo provo. Alla fine scrivo il test.", 40),
    "**Parto dalla cartella.**\nPoi leggo `src/a.ts` e lo provo.\nAlla fine scrivo il test.");
});

test("a note that fits stays on one row", () => {
  assert.equal(dividedNote("Parto dalla cartella. Poi provo.", 80), "**Parto dalla cartella.** Poi provo.");
  assert.equal(dividedNote("Leggo `a.ts`.", 80), "**Leggo `a.ts`.**");
});

test("versions, file names, abbreviations and quoted code do not break a sentence", () => {
  assert.deepEqual(proseSentences("Provo la 0.1.31 su src/a.ts, es. con Node. Poi chiudo."), ["Provo la 0.1.31 su src/a.ts, es. con Node.", "Poi chiudo."]);
  assert.deepEqual(proseSentences("Eseguo `echo Uno. Due` nella shell. `bun` risponde."), ["Eseguo `echo Uno. Due` nella shell.", "`bun` risponde."]);
  assert.deepEqual(proseSentences("Sì. Porto tutto in Talos. **Prima frase. Seconda frase** insieme."), ["Sì. Porto tutto in Talos.", "**Prima frase. Seconda frase** insieme."]);
});

test("a sentence ends also after a short word or an apostrophe, not after an abbreviation", () => {
  assert.deepEqual(proseSentences("Guardo cosa c'e' gia'. Poi vedo come si fa. Chiudo il lavoro."), ["Guardo cosa c'e' gia'.", "Poi vedo come si fa.", "Chiudo il lavoro."]);
  assert.deepEqual(proseSentences("Uso un nome chiaro, es. `workNote`, come dice il sig. Rossi (cfr. Appendice).").length, 1);
});

test("lists, tables, titles and code are left as they were written", () => {
  const blocks = ["## Titolo. Altro titolo lungo", "", "- voce una. Voce ancora una", "1. passo uno. Passo ancora uno", "| a. B | c |", "> nota lunga. Altra nota", "```", "prima riga. Seconda riga", "```"].join("\n");
  assert.equal(dividedNote(blocks, 10), blocks);
  assert.equal(dividedNote("**Pronto** da provare. Ora eseguo.", 10), "**Pronto** da provare.\nOra eseguo.");
});

test("a reopened chat divides the notes between the steps and leaves the final answer as it was", t => {
  const root = mkdtempSync(join(tmpdir(), "talos-work-note-")); t.after(() => rmSync(root, { recursive: true, force: true }));
  const note = "Parto dalla cartella e guardo quali file ci sono. Poi leggo il codice vicino e preparo la modifica.";
  const messages: Message[] = [
    { role: "user", content: [{ type: "text", text: "prova" }] },
    { role: "assistant", content: [{ type: "text", text: note }, { type: "tool_call", id: "a", name: "list_dir", input: { path: "." } }] },
    { role: "tool", content: [{ type: "tool_result", callId: "a", output: "a.ts" }] },
    { role: "assistant", content: [{ type: "text", text: note }] },
  ];
  const session = Session.create(root, "note"); for (const message of messages) session.append(message);
  const shown = plainText(resumeReplay(session, makeTheme(DEFAULT_UI, GOBIDGROUP_DARK), 80));
  assert.match(shown, /ci sono\.\n Poi leggo[^]*─{20}[^]*ci sono\. Poi leggo/);
});

test("no word is lost and no row leaves the chat", () => {
  const theme = makeTheme(DEFAULT_UI, GOBIDGROUP_DARK), words = (text: string): string => text.replace(/[*`]/g, "").replace(/\s+/g, " ").trim();
  const note = "Ho visto due cose utili nella finestra. La tua usa ancora la versione vecchia di `bottom-input.ts`! L'altra è partita stamattina.\n\nMisuro le frasi vere. Poi cambio il disegno.";
  for (const columns of [24, 60, 132]) {
    const shown = plainText(renderWorkNote(note, theme, columns));
    assert.ok(shown.split("\n").every(row => terminalWidth(row) < columns), shown);
    assert.equal(words(shown), words(note));
  }
  assert.match(renderWorkNote(note, theme, 132), /\x1b\[1m/);
});
