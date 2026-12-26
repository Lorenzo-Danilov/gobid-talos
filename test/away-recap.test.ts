import { test } from "node:test";
import assert from "node:assert/strict";
import { AwayRecap, renderAwayReport, type AwayReport } from "../src/tui/away-recap.js";
import { BottomInput } from "../src/tui/bottom-input.js";
import { makeTheme } from "../src/tui/branding.js";
import { DEFAULT_UI } from "../src/core/config.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
import { useUiPreferences } from "../src/tui/ui-preferences.js";

const MINUTE = 60_000;
const turn = (extra: object = {}) => ({ files: ["a.ts"], commands: 1, answer: "## Fatto tutto\naltro", failed: false, ...extra });

test("only work finished during a long absence is summed up, once", t => {
  t.after(() => useUiPreferences({}));
  let clock = 0; const recap = new AwayRecap(() => clock);
  recap.finished(turn()); clock = MINUTE; assert.equal(recap.returned(0), undefined);
  recap.finished(turn()); clock = 20 * MINUTE; recap.finished(turn({ files: ["a.ts", "b.ts"] })); clock = 30 * MINUTE;
  assert.equal(recap.returned(0, 2 * MINUTE, 1)?.turns.length, 1); assert.equal(recap.returned(2 * MINUTE), undefined);
  useUiPreferences({ recapMinutes: 0 }); recap.finished(turn()); clock = 90 * MINUTE; assert.equal(recap.returned(0), undefined);
});

test("a long turn that was watched to its end is not summed up", () => {
  let clock = 40 * MINUTE; const recap = new AwayRecap(() => clock);
  recap.finished(turn()); clock += MINUTE; assert.equal(recap.returned(0), undefined);
  recap.finished(turn()); clock += 11 * MINUTE; assert.equal(recap.returned(0)?.turns.length, 1);
  recap.finished(turn()); clock += MINUTE; assert.equal(recap.returned(clock, clock - 20 * MINUTE)?.turns.length, 1);
});

const recapText = (answer: string, width: number, awayMs = 42 * MINUTE): string =>
  plainText(renderAwayReport({ awayMs, turns: [turn({ answer })], questions: 0 }, makeTheme(DEFAULT_UI), width));

test("the recap says what was done and how the last answer begins", () => {
  const text = plainText(renderAwayReport({ awayMs: 42 * MINUTE, turns: [turn(), turn({ files: ["b.ts"], commands: 2, answer: "", failed: true })], questions: 1 }, makeTheme(DEFAULT_UI), 160));
  assert.deepEqual(text.trim().split("\n").map(row => row.trim()), ["※ Riepilogo · mentre non c'eri (42m)",
    "1 lavoro finito · 1 interrotto · 2 file modificati · 3 comandi · una domanda ti aspetta", "Ultima risposta: Fatto tutto"]);
});

test("a narrow chat shows the whole recap on several aligned rows, with no markdown left over", () => {
  const answer = "**Talos 0.1.31 è in produzione**, su GitHub e su npm: [pagina della release](https://example.com/release). L'estensione VS Code passa alla 0.14.14.\n\nAltro";
  for (const width of [30, 58, 200]) {
    const rows = recapText(answer, width, 151 * MINUTE + 29_000).trim().split("\n");
    assert.ok(rows.every(row => terminalWidth(row) <= width), rows.join("\n"));
    assert.ok(rows.slice(1).every(row => /^ {3}\S/.test(row)), rows.join("\n"));
    const text = rows.map(row => row.trim()).join(" ");
    assert.match(text, /^※ Riepilogo · mentre non c'eri \(2h 31m\) 1 lavoro finito · 1 file modificato · 1 comando Ultima risposta: Talos 0\.1\.31 è in produzione, su GitHub e su npm: \[ pagina della release \]\. L'estensione VS Code passa alla 0\.14\.14\.$/);
    assert.doesNotMatch(text, /…|\*\*|Altro/);
  }
});

test("the opening paragraph is taken whole and skips rows without words", () => {
  assert.match(recapText("---\n\nPrima riga\nseconda riga\n- voce", 160), /Ultima risposta: Prima riga seconda riga\n/);
  assert.match(recapText("- voce uno\n- voce due", 160), /Ultima risposta: voce uno\n/);
  assert.doesNotMatch(recapText("```\n```", 160), /Ultima risposta/);
});

test("in the chat next to the sidebar the recap is not cut", t => {
  const theme = makeTheme(DEFAULT_UI);
  const input = new BottomInput({ promptText: () => ">", footerLines: () => [], completion: () => null, hint: () => "", onSubmit: async () => {}, onQuit: () => {} });
  const probe = input as unknown as { active: boolean; alternateScreen: boolean; contentColumns?: number; cols(): number; rows(): number; render(): void; renderOutput(): void; renderedLog(): readonly string[] };
  probe.active = true; probe.alternateScreen = true; probe.contentColumns = 58; probe.cols = () => 100; probe.rows = () => 40; probe.render = () => {}; probe.renderOutput = () => {};
  t.after(() => { probe.active = false; });
  input.write(renderAwayReport({ awayMs: 151 * MINUTE, turns: [turn({ answer: "Talos 0.1.31 è in produzione, su GitHub e su npm, con l'estensione VS Code 0.14.14." })], questions: 0 }, theme, input.transcriptWidth() - 1));
  const shown = probe.renderedLog().map(plainText), text = shown.map(row => row.trim()).join(" ");
  assert.ok(shown.every(row => terminalWidth(row) <= 58));
  assert.doesNotMatch(text, /…/); assert.match(text, /con l'estensione VS Code 0\.14\.14\./);
});

test("it appears at the first key after the absence, not when the window is left", t => {
  const reports: AwayReport[] = [];
  const input = new BottomInput({ promptText: () => ">", footerLines: () => [], completion: () => null, hint: () => "", onSubmit: async () => {}, onQuit: () => {}, onReturn: report => { reports.push(report); } });
  const probe = input as unknown as { active: boolean; render(): void; feed(text: string): void; lastInteractionAt: number; leftAt?: number; buffer: string };
  probe.active = true; probe.render = () => {}; t.after(() => { probe.active = false; });
  probe.lastInteractionAt = Date.now() - 20 * MINUTE; input.turnFinished(turn());
  probe.feed("\x1b[O"); assert.equal(reports.length, 0); assert.ok(probe.leftAt);
  probe.leftAt = Date.now() - 20 * MINUTE; probe.feed("c"); probe.feed("i"); assert.equal(reports.length, 1); assert.equal(probe.buffer, "ci");
});
