import { test } from "node:test";
import assert from "node:assert/strict";
import { BottomInput } from "../src/tui/bottom-input.js";
import { makeTheme } from "../src/tui/branding.js";
import { DEFAULT_UI } from "../src/core/config.js";
import { withCommandFeedback } from "../src/tui/command-feedback.js";
import { compactionRecap, idleCompactionNote, writeCompactionRecap } from "../src/tui/compaction-recap.js";
import { readableSummary } from "../src/tui/compaction-summary.js";
import type { InputControl } from "../src/tui/repl.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";

const theme = makeTheme(DEFAULT_UI, GOBIDGROUP_DARK);
const SUMMARY = [
  "INDICE", "1 rilascio", "2 workflow", "", "DEFINIZIONI",
  "@goal[current]: pubblicare la 0.1.31 su GitHub e npm", "@goal[superato]: rilascio 0.1.30",
  "@stato[done]:", "- test corretti in `bottom-input.ts`", "    - dettaglio del test", "- controlli verdi", "@stato[done] rilasci:", "- eseguibili provati", "@stato[done, da checkpoint]: note riscritte",
  "@stato[pending]: provare gli eseguibili ARM", "@blocker[rete]: npm lento", "@vincolo[user]: niente push senza chiedere", "@file[src/tui/repl.ts]: modificato",
  "@next[action]: attendere la conferma", "", "RELAZIONI", "@R: test -> controlli", "", "OUTPUT: rilascio pronto", "",
  "STATO DI RIPRESA (dati della sessione)", "Richiesta utente in corso: \"fai\\nrelease\"", "Stato del piano al checkpoint; prima di agire verifica lo stato corrente con gobidgroup_status.",
  '{"ref":"r/T01","status":"completed","title":"Preparare la versione","evidence":"build riuscita"}', '{"ref":"r/T02","status":"pending","title":"Pubblicare"}',
].join("\n");
const context = (summary?: string) => ({ tokensBefore: 182_000, tokensAfter: 24_500, ...(summary === undefined ? {} : { summary }) });
const isRule = (row: string): boolean => /^\s*[─━]+$/.test(row);
const shown = (rows: readonly string[]): string => rows.map(row => plainText(row).trim()).filter(row => row && !isRule(row)).join(" ");

function chat(t: { after(run: () => void): void }, columns: number) {
  const input = new BottomInput({ promptText: () => ">", footerLines: () => [], completion: () => null, hint: () => "", onSubmit: async () => {}, onQuit: () => {} });
  const probe = input as unknown as { active: boolean; alternateScreen: boolean; contentColumns?: number; cols(): number; rows(): number; render(): void; renderOutput(): void; renderedLog(): readonly string[]; touchLog(): void; folds: { expanded: boolean }[] };
  probe.active = true; probe.alternateScreen = true; probe.contentColumns = columns; probe.cols = () => 100; probe.rows = () => 40; probe.render = () => {}; probe.renderOutput = () => {};
  t.after(() => { probe.active = false; });
  return { input, probe };
}

test("the recap tells in words what the compaction kept", () => {
  const { visible } = compactionRecap(context(SUMMARY), idleCompactionNote("idle"), theme, 160);
  assert.deepEqual(visible.map(row => plainText(row).trim()).map(row => isRule(row) ? row[0] : row), [
    "─", "※ Riepilogo · contesto compattato durante l'inattività", "182.000 → 24.500 token",
    "", "Obiettivo", "━", "pubblicare la 0.1.31 su GitHub e npm",
    "", "Fatto", "━", "• test corretti in bottom-input.ts", "• controlli verdi", "• rilasci", "• un'altra voce nel testo completo",
    "", "Da fare", "━", "provare gli eseguibili ARM", "", "Problemi aperti", "━", "npm lento", "", "Prossimo passo", "━", "attendere la conferma",
  ]);
});

test("the full text keeps every entry, without internal notation or JSON", () => {
  const text = shown(compactionRecap(context(SUMMARY), "", theme, 160).hidden);
  assert.match(text, /^Testo completo Argomenti: rilascio, workflow /);
  for (const part of [ "Obiettivo (superato): rilascio 0.1.30", "dettaglio del test", "eseguibili provati", "Fatto (da checkpoint): note riscritte", "Problema aperto (rete): npm lento",
    "Regola: niente push senza chiedere", "File (src/tui/repl.ts): modificato", "• test -> controlli", "In breve: rilascio pronto", "Richiesta in corso: fai release", "✓ Preparare la versione · build riuscita", "○ Pubblicare"]) assert.ok(text.includes(part), part);
  assert.doesNotMatch(text, /@\w|\{"|gobidgroup_|DEFINIZIONI/);
});

test("no row is wider than the chat and nothing is lost when it is narrow", () => {
  for (const width of [30, 58, 200]) {
    const recap = compactionRecap(context(SUMMARY), idleCompactionNote("cache"), theme, width), rows = [...recap.visible, ...recap.hidden];
    assert.ok(rows.every(row => terminalWidth(row) <= width));
    assert.match(shown(recap.visible), /prima della scadenza prevista della cache .*Prossimo passo attendere la conferma$/);
  }
});

test("a long entry stops at the end of a clause and stays whole in the full text", () => {
  const long = "prima parte ".repeat(10).trim() + "; " + "seconda parte ".repeat(20).trim();
  const recap = compactionRecap(context(`@stato[done]: ${long}`), "", theme, 100);
  assert.match(shown(recap.visible), /prima parte …$/);
  assert.ok(shown(recap.hidden).includes(long));
});

test("a summary in plain prose is shown as it is, and a missing one leaves only the heading", () => {
  assert.match(shown(compactionRecap(context("Riassunto semplice."), "", theme, 80).visible), /token Riassunto semplice\.$/);
  const prose = compactionRecap(context(Array.from({ length: 12 }, (_, index) => `riga ${index}`).join("\n")), "", theme, 80);
  assert.equal(prose.visible.length + prose.hidden.length, 15); assert.match(shown(prose.hidden), /^riga 6 .*riga 11$/);
  assert.deepEqual(compactionRecap(context(), "", theme, 80).hidden, []);
  assert.deepEqual(readableSummary(""), { highlights: [], lines: [] });
  assert.deepEqual(readableSummary('{"ref":"r/T01","status":"failed","title":"Compilare"}').lines.map(line => line.text), ["✗ Compilare"]);
});

test("in the chat the full text opens from the recap", t => {
  const { input, probe } = chat(t, 58);
  writeCompactionRecap(input, context(SUMMARY), idleCompactionNote("cache"), input.transcriptWidth(), theme);
  const closed = probe.renderedLog();
  assert.ok(closed.every(row => terminalWidth(row) <= 58)); assert.doesNotMatch(closed.map(plainText).join("\n"), /…/);
  assert.match(shown(closed), /※ Riepilogo .*Prossimo passo attendere la conferma ▸ altre \d+ righe/); assert.match(plainText(closed.findLast(row => row.trim()) ?? ""), /^ ─+$/); assert.doesNotMatch(shown(closed), /Regola:/);
  probe.folds[0]!.expanded = true; probe.touchLog();
  assert.match(shown(probe.renderedLog()), /Regola: niente push senza chiedere.*▾ chiudi/);
});

test("a command can leave its recap in the conversation instead of the temporary panel", async t => {
  const { input, probe } = chat(t, 80), panels: string[] = [];
  await withCommandFeedback(input as unknown as InputControl, async outer => withCommandFeedback(outer, async ctl => {
    writeCompactionRecap(ctl.chatControl!, context(SUMMARY), "", 80, theme);
  }, async rows => { panels.push(...rows); }), async rows => { panels.push(...rows); });
  assert.deepEqual(panels, []); assert.equal(probe.folds.length, 1); assert.match(shown(probe.renderedLog()), /Obiettivo pubblicare/);
});
