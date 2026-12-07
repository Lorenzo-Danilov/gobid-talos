import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  detectDecisions,
  promoteDecisions,
  decisionToRoomRecord,
  DecisionStore,
} from "../src/gobidgroup/decision-promotion.js";
import type { Message } from "../src/core/types.js";


test("detect: 'abbiamo deciso di' (IT) estrae la decisione", () => {
  const hits = detectDecisions("Dopo analisi, abbiamo deciso di usare Postgres invece di Mongo.", "user");
  assert.equal(hits.length, 1);
  assert.match(hits[0]!.decision, /postgres/i);
});

test("detect: 'da ora usiamo' (IT) riconosce la convenzione", () => {
  const hits = detectDecisions("Da ora usiamo conventional commits per i messaggi.", "assistant");
  assert.equal(hits.length, 1);
  assert.match(hits[0]!.decision, /conventional commits/i);
});

test("detect: pattern causale 'la causa era X quindi Y' separa reason e decision", () => {
  const hits = detectDecisions("La causa era un deadlock sul lock globale quindi spostiamo il lock per-riga.", "user");
  assert.equal(hits.length, 1);
  assert.match(hits[0]!.reason, /deadlock/i);
  assert.match(hits[0]!.decision, /per-riga/i);
});

test("detect: 'we decided to' (EN)", () => {
  const hits = detectDecisions("We decided to cache the results because the query was slow.", "assistant");
  assert.equal(hits.length, 1);
  assert.match(hits[0]!.decision, /cache/i);
  assert.match(hits[0]!.reason, /slow/i);
});

test("detect: frase non decisionale -> nessun match", () => {
  const hits = detectDecisions("Il file e' lungo e contiene molte funzioni.", "user");
  assert.equal(hits.length, 0);
});

test("detect: il verbo 'decide' in una frase descrittiva non e' una decisione", () => {
  for (const prose of [
    "Leggo la logica che decide quando scatta il promemoria di salvataggio.",
    "Non ho cambiato quella logica, perché decide anche quando separare i compiti e ha molti test attorno.",
    "Il router decide il modello in base al profilo.",
    "Decido dopo aver letto i test.",
  ]) assert.deepEqual(detectDecisions(prose, "assistant"), [], prose);
  assert.match(detectDecisions("Decido di usare Bun.", "user")[0]!.decision, /bun/i);
  assert.match(detectDecisions("Si decide di tenere SQLite.", "user")[0]!.decision, /sqlite/i);
  assert.match(detectDecisions("Decidiamo che il deploy resta manuale.", "user")[0]!.decision, /deploy resta manuale/i);
});

test("detect: deduplica decisioni identiche nello stesso testo", () => {
  const hits = detectDecisions("Decidiamo di usare X. Abbiamo deciso di usare X.", "user");
  assert.equal(hits.length, 1);
});


test("promote: produce eventi decision.made con dominio, id, task e timestamp", () => {
  const messages: Message[] = [
    { role: "user", content: [{ type: "text", text: "Abbiamo deciso di adottare ESM perche' il bundler lo richiede." }] },
    { role: "assistant", content: [{ type: "text", text: "Ok. Da ora usiamo import/export ovunque." }] },
  ];
  const events = promoteDecisions(messages, { task: "master/T03", now: 12345, startNum: 1 });
  assert.equal(events.length, 2);
  assert.equal(events[0]!.type, "decision.made");
  assert.equal(events[0]!.domain, "decisions");
  assert.equal(events[0]!.id, "D1");
  assert.equal(events[0]!.task, "master/T03");
  assert.equal(events[0]!.createdAt, 12345);
  assert.match(events[0]!.reason, /bundler/i);
  assert.equal(events[0]!.source, "user");
  assert.equal(events[1]!.id, "D2");
  assert.equal(events[1]!.source, "assistant");
});

test("promote: namespace nei id (vassallo/castello)", () => {
  const messages: Message[] = [
    { role: "user", content: [{ type: "text", text: "Decidiamo di usare un timeout di 30s." }] },
  ];
  const events = promoteDecisions(messages, { ns: "auth", now: 1, startNum: 1 });
  assert.equal(events[0]!.id, "auth-D1");
});


test("decisionToRoomRecord: notazione Danilov con termini decisione e dominio", () => {
  const events = promoteDecisions(
    [{ role: "user", content: [{ type: "text", text: "Abbiamo deciso di usare Redis per la cache." }] }],
    { task: "master/T01", now: 100, startNum: 1 },
  );
  const rec = decisionToRoomRecord(events[0]!);
  assert.equal(rec.room, "D1");
  assert.equal(rec.level, 0);
  assert.match(rec.body, /decision.made/);
  assert.match(rec.body, /@decision\[D1\]/);
  assert.match(rec.body, /redis/i);
  assert.ok(rec.terms.includes("decision"));
  assert.ok(rec.terms.includes("decisione"));
});


test("DecisionStore: append, persistenza e ricerca per dominio decisions", () => {
  const dir = mkdtempSync(join(tmpdir(), "dec-"));
  const store = DecisionStore.open(dir, "sess1");
  assert.equal(store.count(), 0);
  assert.equal(store.nextNum(), 1);

  const events = promoteDecisions(
    [{ role: "user", content: [{ type: "text", text: "Abbiamo deciso di usare GraphQL per le API pubbliche." }] }],
    { task: "master/T02", now: 5, startNum: store.nextNum() },
  );
  const written = store.appendAll(events);
  assert.equal(written.length, 1);

  const reopened = DecisionStore.open(dir, "sess1");
  assert.equal(reopened.count(), 1);
  assert.equal(reopened.nextNum(), 2);

  const hits = reopened.search("graphql");
  assert.equal(hits.length, 1);
  assert.match(hits[0]!.event.decision, /graphql/i);

  const byTask = reopened.byTask("master/T02");
  assert.equal(byTask.length, 1);
});

test("DecisionStore: append idempotente sull'id (no duplicati)", () => {
  const dir = mkdtempSync(join(tmpdir(), "dec-"));
  const store = DecisionStore.open(dir, "sess2");
  const ev = promoteDecisions(
    [{ role: "user", content: [{ type: "text", text: "Decidiamo di usare Bun." }] }],
    { now: 1, startNum: 1 },
  )[0]!;
  assert.equal(store.append(ev), true);
  assert.equal(store.append(ev), false);
  assert.equal(store.count(), 1);
});

test("DecisionStore: writer stale ricaricano sotto lock e preservano l'idempotenza", () => {
  const dir = mkdtempSync(join(tmpdir(), "dec-"));
  const firstWriter = DecisionStore.open(dir, "shared");
  const staleWriter = DecisionStore.open(dir, "shared");
  const [first, second, third] = promoteDecisions(
    [
      { role: "user", content: [{ type: "text", text: "Decidiamo di usare Bun." }] },
      { role: "user", content: [{ type: "text", text: "Decidiamo di usare SQLite." }] },
      { role: "user", content: [{ type: "text", text: "Decidiamo di usare TypeScript." }] },
    ],
    { now: 1, startNum: 1 },
  );

  assert.equal(firstWriter.append(first!), true);
  assert.equal(staleWriter.append(first!), false);
  assert.equal(staleWriter.count(), 1);
  assert.equal(staleWriter.nextNum(), 2);
  assert.deepEqual(staleWriter.appendAll([first!, second!]), [second!]);

  assert.equal(firstWriter.append(third!), true);
  assert.deepEqual(
    DecisionStore.open(dir, "shared").all().map((event) => event.id),
    ["D1", "D2", "D3"],
  );
});

test("DecisionStore: nextNum usa il massimo id numerico per namespace anche con gap", () => {
  const dir = mkdtempSync(join(tmpdir(), "dec-"));
  const store = DecisionStore.open(dir, "gaps");
  const base = promoteDecisions(
    [{ role: "user", content: [{ type: "text", text: "Decidiamo di usare Postgres." }] }],
    { now: 1, startNum: 1 },
  )[0]!;
  store.appendAll([
    base,
    { ...base, id: "D4", decision: "Quarta", summary: "Quarta" },
    { ...base, id: "castle-D2", decision: "Seconda castle", summary: "Seconda castle" },
    { ...base, id: "castle-D9", decision: "Nona castle", summary: "Nona castle" },
  ]);

  assert.equal(store.nextNum(), 5);
  assert.equal(store.nextNum("castle"), 10);
  assert.equal(store.nextNum("other"), 1);
});

test("DecisionStore: una collisione nextNum tra writer non perde la seconda decisione", () => {
  const dir = mkdtempSync(join(tmpdir(), "dec-"));
  const firstWriter = DecisionStore.open(dir, "shared-race");
  const secondWriter = DecisionStore.open(dir, "shared-race");
  const firstStart = firstWriter.nextNum();
  const secondStart = secondWriter.nextNum();
  assert.equal(firstStart, secondStart);

  const first = promoteDecisions(
    [{ role: "user", content: [{ type: "text", text: "Decidiamo di usare Bun." }] }],
    { now: 1, startNum: firstStart },
  )[0]!;
  const second = promoteDecisions(
    [{ role: "user", content: [{ type: "text", text: "Decidiamo di usare SQLite." }] }],
    { now: 2, startNum: secondStart },
  )[0]!;

  assert.equal(firstWriter.append(first), true);
  const written = secondWriter.appendAll([second]);
  assert.equal(written.length, 1);
  assert.equal(written[0]?.id, "D2");
  assert.deepEqual(
    DecisionStore.open(dir, "shared-race").all().map((event) => event.decision),
    [first.decision, second.decision],
  );

  assert.deepEqual(secondWriter.appendAll([second]), []);
});

test("DecisionStore: indexBlock elenca le decisioni con link al task", () => {
  const dir = mkdtempSync(join(tmpdir(), "dec-"));
  const store = DecisionStore.open(dir, "sess3");
  store.appendAll(
    promoteDecisions(
      [{ role: "user", content: [{ type: "text", text: "Abbiamo deciso di disattivare il retry automatico." }] }],
      { task: "master/T04", now: 1, startNum: 1 },
    ),
  );
  const block = store.indexBlock();
  assert.match(block, /INDICE_DECISIONI/);
  assert.match(block, /dominio decisions/);
  assert.match(block, /task=master\/T04/);
});
