import { test } from "node:test";
import assert from "node:assert/strict";
import { buildConfig } from "../src/core/config.js";
import { makeTheme } from "../src/tui/branding.js";
import { DetailModalScreen, detailEntry, keyedDetail } from "../src/tui/detail-modal.js";
import { renderLinkButtons } from "../src/tui/link-button.js";
import { getLanguage, setLanguage } from "../src/tui/i18n.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
import { userAnswerHref, userAnswerRows, userAnswerText } from "../src/tui/user-answer-card.js";

const theme = makeTheme(buildConfig({ cwd: process.cwd(), env: { TALOS_NO_GLOBAL_CONFIG: "1" } }).ui);
const call = { name: "ask_user" };
const long = "poter interagirci tramite comandi su qualsiasi cosa che permette di fare talos anche tramite interfaccia, leggere la chat, ricevere notifiche e rispondere alle domande da fuori";

test("only answered ask_user results carry an answer", () => {
  assert.equal(userAnswerText(call, { output: "risposta utente: si", structuredContent: { status: "answered" } }), "si");
  assert.equal(userAnswerText(call, { output: "risposta utente: si" }), "si");
  assert.equal(userAnswerText(call, { output: "risposta utente: si", isError: true }), undefined);
  assert.equal(userAnswerText(call, { output: "L'utente ha saltato la domanda.", structuredContent: { status: "skipped" } }), undefined);
  assert.equal(userAnswerText({ name: "bash" }, { output: "risposta utente: si" }), undefined);
});

test("a long answer wraps inside the width and ends with a button that opens the shared detail modal", () => {
  const original = getLanguage();
  setLanguage("it");
  try {
    const href = userAnswerHref("call-long", "Cosa vuoi poter fare da fuori?", long);
    const rows = userAnswerRows(long, href, 60, theme);
    assert.ok(rows.length >= 3);
    for (const row of rows) assert.ok(terminalWidth(row) <= 59);
    const text = rows.map(plainText);
    assert.ok(text[0]!.startsWith(" │ risposta utente: poter"));
    assert.ok(text.join(" ").replace(/\s+│\s+/g, " ").includes("ricevere"));
    assert.ok(text.at(-1)!.startsWith(" └ "));
    assert.match(text.at(-1)!, /Leggi (tutta )?la risposta/);
    const links = renderLinkButtons(rows).links;
    assert.equal(links.at(-1)?.href, href);
    const entry = detailEntry(href)!;
    assert.equal(entry.subtitle, "Cosa vuoi poter fare da fuori?");
    const modal = new DetailModalScreen(entry).render(80, 20).map(plainText).join("\n");
    assert.ok(modal.includes("Risposta utente"));
    assert.ok(modal.replace(/\s+/g, " ").includes("ricevere notifiche e rispondere"));
  } finally { setLanguage(original); }
});

test("a short answer stays on one row without a button", () => {
  const rows = userAnswerRows("si", userAnswerHref("call-short", "Procedo?", "si"), 80, theme);
  assert.equal(rows.length, 1);
  assert.ok(plainText(rows[0]!).startsWith(" └ "));
  assert.equal(renderLinkButtons(rows).links.length, 0);
});

test("keyed details reuse the same href for the same key", () => {
  let created = 0;
  const make = () => { created++; return { title: "x", body: () => [] }; };
  assert.equal(keyedDetail("test:same", make), keyedDetail("test:same", make));
  assert.equal(created, 1);
});
