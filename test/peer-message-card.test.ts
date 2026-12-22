import { test } from "node:test";
import assert from "node:assert/strict";
import { stdout } from "node:process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BottomInput } from "../src/tui/bottom-input.js";
import { makeTheme } from "../src/tui/branding.js";
import { DEFAULT_UI } from "../src/core/config.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
import { peerMessageCard, peerMessageFromText } from "../src/tui/peer-message-card.js";
import { setLanguage } from "../src/tui/i18n.js";
import { Session } from "../src/core/session.js";
import { workspaceMessageText } from "../src/core/workspace-sessions.js";
import { resumeReplay } from "../src/tui/session-replay.js";

const theme = makeTheme(DEFAULT_UI, GOBIDGROUP_DARK);
const message = "Sto per fare due modifiche piccole in scripts/bench-readme.mjs: 1) nel mio blocco QUALITY_TEXT; 2) una riga di avvertenza subito dopo il titolo.\n\nNon tocco i grafici.";

test("the first row is a gray session notification and the details are plain readable text", () => {
  setLanguage("it");
  const card = peerMessageCard("Benchmark", message, 100, theme, "read");
  assert.equal(plainText(card.header), "  ◦ Sessione Benchmark  ·  messaggio letto dall'agente");
  assert.notEqual(card.header, plainText(card.header), "the header is painted gray");
  assert.match(plainText(card.summary), /^ {3}└ Sto per fare due modifiche/);
  assert.ok(terminalWidth(plainText(card.summary)) <= 99 - 20, "room for the details button");
  const body = card.body.map(plainText);
  assert.deepEqual(card.body, body, "expanded text keeps the normal color");
  assert.ok(body.includes(""), "paragraph breaks stay");
  assert.ok(body.filter(Boolean).every(row => row.startsWith("     ") && terminalWidth(row) <= 99));
  assert.match(body.join(" "), /Non tocco i grafici\./);
  assert.match(plainText(peerMessageCard("x", "y", 80, theme).header), /messaggio in coda$/);
});

test("a stored peer message replays as a session notification, never as a user prompt with raw JSON", () => {
  setLanguage("it");
  const stored = Session.create(mkdtempSync(join(tmpdir(), "talos-peer-")), "peer");
  stored.append({ role: "user", content: [{ type: "text", text: workspaceMessageText({ id: "m1", from: "47bca6dd", fromSession: "s-mxfx", fromLabel: "Benchmark", to: "me", text: "FYI fatto: grafici aggiunti.\n\nREADME liberi.", sentAt: 1 } as never) }] });
  const folds: { start: number; end: number; summary: string }[] = [];
  const out = plainText(resumeReplay(stored, theme, 100, undefined, undefined, fold => folds.push(fold)));
  assert.match(out, /◦ Sessione Benchmark  ·  messaggio letto dall'agente/);
  assert.doesNotMatch(out, /›|\{"id"|dati di collaborazione/);
  assert.equal(folds.length, 1);
  assert.match(plainText(folds[0]!.summary), /└ FYI fatto: grafici aggiunti\. README liberi\./);
  const flat = plainText(resumeReplay(stored, theme, 100));
  assert.match(flat, /FYI fatto/);
  assert.doesNotMatch(flat, /\{"id"/);
  assert.equal(peerMessageFromText("ciao"), null);
});

test("control sequences never reach the card", () => {
  const card = peerMessageCard("x\u001b]0;pwned\u0007", "ok\u001b[2J fine", 80, theme);
  for (const row of [card.header, card.summary, ...card.body]) assert.doesNotMatch(plainText(row), /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/);
});

test("collapsed, the preview and the details button share one row; expanded, the full text appears", t => {
  setLanguage("en");
  const original = stdout.write;
  stdout.write = (() => true) as typeof stdout.write;
  const ui = new BottomInput({ promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null,
    onSubmit: async () => {}, onQuit: () => {} });
  const probe = ui as unknown as { active: boolean; cols(): number; rows(): number; paintedRows: readonly string[]; render(): void };
  probe.active = true; probe.cols = () => 100; probe.rows = () => 30;
  t.after(() => { ui.requestQuit(); stdout.write = original; setLanguage("it"); });
  const card = peerMessageCard("Benchmark", message, ui.conversationWidth(), theme);
  ui.write("\n" + card.header + "\n");
  const start = ui.logLength();
  ui.write(card.body.join("\n") + "\n");
  const fold = ui.fold(start, ui.logLength(), card.summary);
  probe.render();
  const closed = probe.paintedRows.map(plainText);
  const header = closed.findIndex(row => /◦ Session Benchmark {2}· {2}message queued/.test(row));
  assert.ok(header >= 0, closed.join("\n"));
  assert.match(closed[header + 1]!, /^ {3}└ Sto per fare.*▸ (?:details|dettagli)$/);
  assert.doesNotMatch(closed.join("\n"), /Non tocco i grafici/);
  ui.toggleFold(fold); probe.render();
  const open = probe.paintedRows.map(plainText).join("\n");
  assert.match(open, /▾ (?:collapse|chiudi)/);
  assert.match(open, /Non tocco i grafici/);
});
