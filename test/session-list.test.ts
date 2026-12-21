import {join} from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { Session, listSessions } from "../src/core/session.js";
import type { Message } from "../src/core/types.js";
import { sessionTitle } from "../src/core/session-title.js";

function userMsg(text: string): Message {
  return { role: "user", content: [{ type: "text", text }] };
}
function asstMsg(text: string): Message {
  return { role: "assistant", content: [{ type: "text", text }] };
}

test("listSessions: elenca le sessioni con nome, anteprima e conteggio", () => {
  const dir = mkdtempSync(`${tmpdir()}/talos-ls-`);
  const a = Session.create(dir, "alpha");
  a.setName("Sessione A");
  a.append(userMsg("crea una SaaS di fatturazione"));
  a.append(asstMsg("ok"));

  const b = Session.create(dir, "beta");
  b.append(userMsg("refactor del modulo auth"));

  const list = listSessions(dir);
  assert.equal(list.length, 2);
  const alpha = list.find((s) => s.id === "alpha");
  assert.ok(alpha);
  assert.equal(alpha!.name, "Sessione A");
  assert.equal(alpha!.messages, 2);
  assert.match(alpha!.preview, /SaaS di fatturazione/);
});

test("listSessions: ordina dalla piu' recente e salta le vuote", () => {
  const dir = mkdtempSync(`${tmpdir()}/talos-ls2-`);
  const old = Session.create(dir, "vecchia");
  old.append(userMsg("primo"));
  Session.create(dir, "vuota");
  for (const written = Date.now(); Date.now() <= written;);
  const recent = Session.create(dir, "recente");
  recent.append(userMsg("ultimo"));

  const list = listSessions(dir);
  const ids = list.map((s) => s.id);
  assert.ok(!ids.includes("vuota"));
  assert.equal(list[0]!.id, "recente");
  assert.equal(list[list.length - 1]!.id, "vecchia");
});

test("listSessions: anteprima ignora i tag iniettati ([..]/@..)", () => {
  const dir = mkdtempSync(`${tmpdir()}/talos-ls3-`);
  const s = Session.create(dir, "tagged");
  s.append(userMsg("[GOBIDGROUP] direttiva\n@strumento globale\ncostruisci il pannello report"));
  const [only] = listSessions(dir);
  assert.match(only!.preview, /costruisci il pannello report/);
});

test("listSessions: dir inesistente -> lista vuota", () => {
  assert.deepEqual(listSessions(`${tmpdir()}/talos-nope-${Math.floor(performance.now())}`), []);
});

test("resume titles omit GOAL and internal headings, including compacted sessions", () => {
  const dir = mkdtempSync(`${tmpdir()}/talos-titles-`);
  const session = Session.create(dir, "headings");
  session.append(userMsg("INDICE\n1 = ruolo\nDEFINIZIONI\n@agente: Talos\nGOAL: sistema il pannello delle chat\nOUTPUT"));
  const kept = session.append(asstMsg("risposta"));
  session.compact("GOAL: riassunto tecnico", kept.id, 5000);
  const [summary] = listSessions(dir);
  assert.equal(summary?.preview, "sistema il pannello delle chat");
  assert.equal(summary?.messages, 2);
  assert.equal(sessionTitle("INDICE"), "");
  assert.equal(sessionTitle("GOAL: aggiorna la pagina"), "aggiorna la pagina");
  assert.equal(sessionTitle("INDICE\n@task[1]: tecnico\nCorreggi il login"), "Correggi il login");
  assert.equal(sessionTitle("Il mio indice dei documenti"), "Il mio indice dei documenti");
});

test('listSessions skips legacy runtime receipts when choosing the conversation preview',async()=>{
 const {AGENT_NOTIFICATION_HEADING}=await import('../src/core/message-visibility.js');
 const dir=mkdtempSync(join(tmpdir(),'talos-runtime-preview-')),saved=Session.create(dir,'runtime-preview');
 saved.append(userMsg(AGENT_NOTIFICATION_HEADING+'\n[TALOS_BACKGROUND_EVENTS]\nPRIVATE_RUNTIME_RECEIPT'));
 saved.append(userMsg('Correggi la pagina di accesso'));
 assert.equal(listSessions(dir)[0]!.preview,'Correggi la pagina di accesso');
});

test('resume names and previews reject continuation summaries while recovering the real request',()=>{
 const dir=mkdtempSync(join(tmpdir(),'talos-continuation-title-')),s=Session.create(dir,'continued');
 const summary='This session is being continued from a previous conversation that ran out of context. The summary below covers the earlier portion.\nGOAL: PRIVATE_SUMMARY_GOAL';
 s.setName(summary);s.append(userMsg(summary));s.append(userMsg('Avvia Company OS'));s.append(asstMsg('Procedo'));
 const row=listSessions(dir)[0]!;assert.equal(row.name,null);assert.equal(row.preview,'Avvia Company OS');
 assert.equal(sessionTitle(summary),'');assert.equal(sessionTitle(summary.slice(0,100)),'');
 assert.equal(Session.load(dir,s.id).name,summary);assert.match(JSON.stringify(s.history()),/PRIVATE_SUMMARY_GOAL/);
 assert.equal(sessionTitle('Spiega come funziona la continuazione di una sessione'),'Spiega come funziona la continuazione di una sessione');
});

test("listSessions: esclude le sessioni interne di collaboratori (kw-) e revisori (rev-)", () => {
  const dir = mkdtempSync(`${tmpdir()}/talos-ls-int-`);
  Session.create(dir, "s-principale").append(userMsg("lavoro dell'utente"));
  Session.create(dir, "kw-s-principale-abc-a-fix-vault").append(userMsg("OBIETTIVO_ATTIVITA"));
  Session.create(dir, "rev-s-principale-1795098493353").append(userMsg("Sei il REVISORE del team"));
  assert.deepEqual(listSessions(dir).map((s) => s.id), ["s-principale"]);
  assert.deepEqual(listSessions(dir, { includeArchived: true }).map((s) => s.id), ["s-principale"]);
});

test("listSessions: riusa il riassunto se il file non cambia e lo aggiorna se cambia", () => {
  const dir = mkdtempSync(`${tmpdir()}/talos-ls-cache-`);
  const s = Session.create(dir, "s-cache");
  s.append(userMsg("primo obiettivo"));
  assert.equal(listSessions(dir)[0]!.messages, 1);
  assert.equal(listSessions(dir)[0]!.messages, 1);
  s.append(asstMsg("risposta"));
  s.setName("Rinominata");
  const after = listSessions(dir)[0]!;
  assert.equal(after.messages, 2);
  assert.equal(after.name, "Rinominata");
  s.setArchived(true);
  assert.equal(listSessions(dir).length, 0);
  assert.equal(listSessions(dir, { includeArchived: true }).length, 1);
});
