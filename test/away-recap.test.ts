import { test } from "node:test";
import assert from "node:assert/strict";
import { AwayRecap, renderAwayReport, type AwayReport } from "../src/tui/away-recap.js";
import { BottomInput } from "../src/tui/bottom-input.js";
import { makeTheme } from "../src/tui/branding.js";
import { DEFAULT_UI } from "../src/core/config.js";
import { plainText } from "../src/tui/terminal-text.js";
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

test("the recap says what was done and how the last answer begins", () => {
  const text = plainText(renderAwayReport({ awayMs: 42 * MINUTE, turns: [turn(), turn({ files: ["b.ts"], commands: 2, answer: "", failed: true })], questions: 1 }, makeTheme(DEFAULT_UI), 160));
  assert.match(text, /Mentre non c'eri \(42m 0s\)\s+1 lavoro finito · 1 interrotto · 2 file modificati · 3 comandi · una domanda ti aspetta/); assert.match(text, /Ultima risposta: Fatto tutto\n/);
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
