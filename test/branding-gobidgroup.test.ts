import { test } from "node:test";
import assert from "node:assert/strict";
import {
  gobidgroupFooterLine,
  renderAssistantSegment,
  renderAssistantTurnEnd,
  renderAssistantTurnStart,
  renderUserMessage,
  renderCastleBorn,
  renderGobidGroupNotice,
  renderGobidGroupStatus,
  type TuiTheme,
} from "../src/tui/branding.js";
import type { GobidGroupState } from "../src/gobidgroup/runtime.js";
import { plainText } from "../src/tui/terminal-text.js";

const plain: TuiTheme = new Proxy({}, { get: () => (s: string) => s }) as TuiTheme;

test("chat: una riga vuota separa risposta, nuovo messaggio utente e risposta successiva", () => {
  const transcript = renderAssistantSegment("Prima risposta.", plain, 80)
    + renderUserMessage("Seconda domanda", plain, 80)
    + renderAssistantSegment("Seconda risposta.", plain, 80);
  assert.match(transcript, /Prima risposta\.\n\n › Seconda domanda/);
  assert.match(transcript, /Seconda domanda[^\n]*\n\n Seconda risposta/);
  assert.doesNotMatch(transcript, /\n\n\n/);
});

test("chat compatta: prosa senza pallini automatici o intestazioni ripetute", () => {
  const clean = (value: string): string => value.replace(/\x1b\[[0-9;]*m/g, "");
  const start = clean(renderAssistantSegment("Analizzo il progetto.", plain, 100, undefined, "start", 1));
  const progress = clean(renderAssistantSegment("Correggo il layout.", plain, 100, undefined, "progress", 2));
  const final = clean(renderAssistantSegment("Modifica completata.", plain, 100, undefined, "final", 3));
  const end = clean(renderAssistantTurnEnd(plain, 3));

  assert.doesNotMatch(start + progress + final, /TALOS|Aggiornamento|Risultato|•/);
  assert.match(start, /Analizzo il progetto/);
  assert.doesNotMatch(progress, /TALOS/);
  assert.match(progress, /Correggo il layout/);
  assert.match(final, /Modifica completata/);
  for (const segment of [start, progress, final]) {
    assert.equal(segment.trimEnd().split("\n").length, 2);
  }
  assert.equal(end, "");
});

test("gerarchia chat: un tool diretto puo' aprire il turno prima del testo", () => {
  const clean = (value: string): string => value.replace(/\x1b\[[0-9;]*m/g, "");
  const start = clean(renderAssistantTurnStart(plain, 100));
  const final = clean(renderAssistantSegment("Operazione completata.", plain, 100, undefined, "final", 1));

  assert.equal(start, "");
  assert.doesNotMatch(final, /TALOS/);
  assert.match(final, /Operazione completata/);
});

function state(castles: GobidGroupState["kingdom"]["castles"]): GobidGroupState {
  return { mode: "sticky", goal: "g", kingdom: { castles } };
}

const castle = (slug: string, title: string, statuses: ("pending" | "completed" | "running" | "failed")[]) => ({
  slug,
  title,
  maskTarget: "0x0001",
  tasks: statuses.map((s, i) => ({ id: `T0${i + 1}`, bit: i, mask: "0x0001", title: `task ${i}`, status: s })),
});

test("footer regno: vuoto senza castelli", () => {
  assert.equal(gobidgroupFooterLine(state([]), plain, 100), "");
});

test("footer piano: singolo flusso mostra titolo e progresso + hint Ctrl+G", () => {
  const line = gobidgroupFooterLine(state([castle("master", "Backend", ["completed", "pending"])]), plain, 100);
  assert.match(line, /lista «Backend»/);
  assert.match(line, /1\/2 attività/);
  assert.match(line, /Ctrl\+G/);
});

test("footer lista: più gruppi con attività in corso e fallite", () => {
  const line = gobidgroupFooterLine(
    state([castle("a", "A", ["running"]), castle("b", "B", ["failed", "completed"])]),
    plain,
    120,
  );
  assert.match(line, /2 gruppi/);
  assert.match(line, /1 in corso/);
  assert.match(line, /1 fallita/);
});

test("avvisi regno: castello/regno/start/done/fail hanno glifi distinti", () => {
  assert.match(renderGobidGroupNotice("castle", "nuovo gruppo", plain), /◆ nuovo gruppo/);
  assert.match(renderGobidGroupNotice("kingdom", "lista: 2", plain), /◆ lista: 2/);
  assert.match(renderGobidGroupNotice("start", "attività T01 in corso", plain), /▸ attività T01 in corso/);
  assert.match(renderGobidGroupNotice("done", "attività T01 completata", plain), /✦ attività T01 completata/);
  assert.match(renderGobidGroupNotice("fail", "attività T01 fallita", plain), /✗ attività T01 fallita/);
});

test("status box: vuoto senza castelli, popolato con essi", () => {
  assert.equal(renderGobidGroupStatus(state([]), plain, 100), "");
  const box = renderGobidGroupStatus(state([castle("master", "X", ["completed"])]), plain, 100);
  assert.match(box, /T01/);
  assert.match(box, /✦/);
});

test("piano creato: riepilogo compatto e terminologia orientata all'utente", () => {
  const line = renderCastleBorn({
    title: "Correzioni frontend",
    slug: "frontend-fix",
    tasks: Array.from({ length: 10 }, (_, index) => `attività ${index + 1}`),
    kingdomCount: 2,
  }, plain, 120);
  assert.match(line, /10 attività/);
  assert.match(line, /2 gruppi/);
  assert.doesNotMatch(line, /castell|stanz|regno/i);
  assert.ok(line.trim().split("\n").length <= 1);
});

test("messaggio utente: sotto la barra un rimando per ogni immagine allegata, una sola volta", () => {
  const out = plainText(renderUserMessage("guarda [Image #3] e img #4, ancora [Image #3]", plain, 80));
  const rows = out.split("\n").filter(row => row.includes("└"));
  assert.deepEqual(rows.map(row => row.trim()), ["└ [Image #3]", "└ [Image #4]"]);
  assert.equal(plainText(renderUserMessage("solo testo", plain, 80)).includes("└"), false);
});
