import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MemoryStore } from "../src/gobidgroup/memory-store.js";

test("memory-store: append persiste eventi append-only e ricarica", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-memory-"));
  const store = MemoryStore.open(dir, "s1");

  const ev = store.append({
    type: "decision.made",
    domain: "decisions",
    subject: "architettura-memoria",
    summary: "Memory OS append-only",
    body: "Usare eventi come fonte unica e viste materializzate.",
    terms: ["memory", "append-only", "views"],
    links: [{ rel: "touches", target: "src/gobidgroup/memory-store.ts", domain: "files" }],
    payload: { stable: true },
    createdAt: 123,
  });

  assert.equal(ev.id, "E1");
  assert.equal(existsSync(join(dir, "s1.memory.events.jsonl")), false);
  assert.equal(existsSync(join(dir, "s1.jsonl")), true);

  const reloaded = MemoryStore.open(dir, "s1");
  assert.equal(reloaded.count(), 1);
  assert.equal(reloaded.all()[0]?.subject, "architettura-memoria");
  assert.deepEqual(reloaded.all()[0]?.links[0], { rel: "touches", target: "src/gobidgroup/memory-store.ts", domain: "files" });
});

test("memory-store: query filtra per dominio, tipo e soggetto", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-memory-"));
  const store = MemoryStore.open(dir, "s1");
  store.append({ type: "room.closed", domain: "rooms", subject: "R1", summary: "Fix login", createdAt: 1 });
  store.append({ type: "vision.updated", domain: "vision", subject: "T1", summary: "Vision prodotto", createdAt: 2 });
  store.append({ type: "note.added", domain: "notes", subject: "R1", summary: "Decisione OAuth", createdAt: 3 });

  assert.deepEqual(store.query({ domain: "rooms" }).map((e) => e.id), ["E1"]);
  assert.deepEqual(store.query({ type: "note.added" }).map((e) => e.id), ["E3"]);
  assert.deepEqual(store.query({ subject: "R1" }).map((e) => e.id), ["E1", "E3"]);
});

test("memory-store: search ranka testo e termini, query vuota ritorna recenti", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-memory-"));
  const store = MemoryStore.open(dir, "s1");
  store.append({ type: "room.closed", domain: "rooms", subject: "R1", summary: "Calcolo IVA fattura", terms: ["iva", "fattura"], createdAt: 1 });
  store.append({ type: "room.closed", domain: "rooms", subject: "R2", summary: "Giacenza magazzino PMP", body: "prezzo medio ponderato", terms: ["magazzino"], createdAt: 2 });

  assert.equal(store.search("prezzo medio magazzino", { limit: 1 })[0]?.event.subject, "R2");
  assert.deepEqual(store.search("", { limit: 2 }).map((h) => h.event.subject), ["R2", "R1"]);
});

test("memory-store: due writer con viste stale assegnano id univoci", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-memory-"));
  const writerA = MemoryStore.open(dir, "shared");
  const writerB = MemoryStore.open(dir, "shared");

  const a = writerA.append({ type: "note.added", domain: "notes", subject: "a", summary: "primo" });
  const b = writerB.append({ type: "note.added", domain: "notes", subject: "b", summary: "secondo" });
  const c = writerA.append({ type: "note.added", domain: "notes", subject: "c", summary: "terzo" });

  assert.deepEqual([a.id, b.id, c.id], ["E1", "E2", "E3"]);
  assert.deepEqual(MemoryStore.open(dir, "shared").all().map((event) => event.id), ["E1", "E2", "E3"]);
});

test("memory-store: un id esplicito duplicato non corrompe il log", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-memory-"));
  const store = MemoryStore.open(dir, "s1");
  store.append({ id: "custom", type: "note.added", domain: "notes", subject: "a", summary: "primo" });

  assert.throws(
    () => store.append({ id: "CUSTOM", type: "note.added", domain: "notes", subject: "b", summary: "duplicato" }),
    /id duplicato/i,
  );
  assert.equal(MemoryStore.open(dir, "s1").count(), 1);
});

test("memory-store: l'id automatico avanza oltre gli E<n> espliciti", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-memory-"));
  const store = MemoryStore.open(dir, "s1");
  store.append({ id: "E10", type: "note.added", domain: "notes", subject: "a", summary: "esplicito" });

  const automatic = store.append({ type: "note.added", domain: "notes", subject: "b", summary: "automatico" });
  assert.equal(automatic.id, "E11");
});

test("memory-store: lazy search index sees concurrent appends after its first search", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-memory-"));
  const a = MemoryStore.open(dir, "shared");
  const b = MemoryStore.open(dir, "shared");
  a.append({ type: "note", domain: "notes", subject: "a", summary: "alpha" });
  assert.equal(a.search("alpha").length, 1);
  b.append({ type: "note", domain: "notes", subject: "b", summary: "beta" });
  a.append({ type: "note", domain: "notes", subject: "c", summary: "gamma" });
  assert.equal(a.search("beta")[0]?.event.subject, "b");
  assert.equal(a.search("gamma")[0]?.event.subject, "c");
  assert.equal(a.search("alpha", { domain: "notes" })[0]?.event.subject, "a");
});

test("memory-store: appendMany scrive il batch con id consecutivi e ricaricabili", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-memory-"));
  const store = MemoryStore.open(dir, "s1");
  store.append({ type: "note.added", domain: "notes", subject: "zero", summary: "prima del batch" });

  const written = store.appendMany([
    { type: "note.added", domain: "notes", subject: "a", summary: "uno" },
    { type: "note.added", domain: "notes", subject: "b", summary: "due" },
    { type: "note.added", domain: "notes", subject: "c", summary: "tre" },
  ]);

  assert.deepEqual(written.map((event) => event.id), ["E2", "E3", "E4"]);
  assert.equal(store.count(), 4);
  assert.deepEqual(MemoryStore.open(dir, "s1").all().map((event) => event.subject), ["zero", "a", "b", "c"]);
  assert.deepEqual(store.appendMany([]), []);
  assert.equal(MemoryStore.open(dir, "s1").count(), 4);
});

test("memory-store: appendBatch costruisce una volta sola sulla vista aggiornata", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-memory-"));
  const stale = MemoryStore.open(dir, "shared");
  const other = MemoryStore.open(dir, "shared");
  other.appendMany([
    { type: "note.added", domain: "notes", subject: "x", summary: "altro writer" },
    { type: "note.added", domain: "notes", subject: "y", summary: "altro writer" },
  ]);

  let builds = 0;
  let visible = 0;
  const written = stale.appendBatch((draft) => {
    builds++;
    visible = draft.events.length;
    const first = draft.allocateId();
    const second = draft.allocateId();
    return [
      { id: first, type: "note.added", domain: "notes", subject: "a", summary: "uno" },
      { id: second, type: "note.added", domain: "notes", subject: "b", summary: "due", links: [{ rel: "follows", target: first }] },
      { type: "note.added", domain: "notes", subject: "c", summary: "tre" },
    ];
  });

  assert.equal(builds, 1);
  assert.equal(visible, 2);
  assert.deepEqual(written.map((event) => event.id), ["E3", "E4", "E5"]);
  assert.equal(written[1]?.links[0]?.target, "E3");
  assert.deepEqual(MemoryStore.open(dir, "shared").all().map((event) => event.id), ["E1", "E2", "E3", "E4", "E5"]);
});

test("memory-store: un id duplicato nel batch non scrive nessun evento", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-memory-"));
  const store = MemoryStore.open(dir, "s1");

  assert.throws(
    () => store.appendMany([
      { id: "dup", type: "note.added", domain: "notes", subject: "a", summary: "uno" },
      { id: "DUP", type: "note.added", domain: "notes", subject: "b", summary: "due" },
    ]),
    /id duplicato/i,
  );
  assert.equal(store.count(), 0);
  assert.equal(MemoryStore.open(dir, "s1").count(), 0);
});

test("memory-store: refresh vede gli eventi di un altro writer senza scrivere", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-memory-"));
  const reader = MemoryStore.open(dir, "shared");
  const writer = MemoryStore.open(dir, "shared");
  writer.append({ type: "note.added", domain: "notes", subject: "a", summary: "uno" });

  assert.equal(reader.count(), 0);
  reader.refresh();
  assert.equal(reader.count(), 1);
  assert.equal(reader.all()[0]?.subject, "a");
});
