import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MemoryStore } from "../src/gobidgroup/memory-store.js";
import { RoomMemory } from "../src/gobidgroup/room-memory.js";
import { GobidGroupPlanStore } from "../src/gobidgroup/plan-store.js";
import { GobidGroupVisionStore, createVision } from "../src/gobidgroup/vision.js";
import { ContextStoreReader } from "../src/gobidgroup/context-store-reader.js";
import { DecisionStore, decisionToRoomRecord, isRecognizedDecision, promoteDecisions, type DecisionEvent } from "../src/gobidgroup/decision-promotion.js";
import { collectCandidates } from "../src/gobidgroup/candidate-collector.js";
import { buildMemoryPacket } from "../src/gobidgroup/memory-packet.js";
import { loadContextStoreSnapshot, invalidateContextSnapshots } from "../src/gobidgroup/context-snapshot.js";

function fixture(run: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), "talos-reader-"));
  try { run(dir); } finally { invalidateContextSnapshots(); rmSync(dir, { recursive: true, force: true }); }
}
function seed(dir: string, scope: string): void {
  GobidGroupPlanStore.open(dir, scope).setCastle("master", "Plan", ["Check"]);
  GobidGroupVisionStore.open(dir, scope).set(createVision({ taskId: "T1", goal: "Goal", value: "Continuity" }));
  RoomMemory.open(dir, scope).append({ room: "R1", title: "Room", body: "Body", terms: ["room"],
    children: [], parent: null, createdAt: 1, level: 0 });
}

test("context reader: each store opens once per scope across collector and packet; views stay stable", () => fixture(dir => {
  seed(dir, "current"); seed(dir, "other");
  const originals = { memory: MemoryStore.open, plan: GobidGroupPlanStore.open, rooms: RoomMemory.open, vision: GobidGroupVisionStore.open };
  const counts = new Map<string, number>();
  const count = (kind: string, scope: string): void => { const key = `${kind}/${scope}`; counts.set(key, (counts.get(key) ?? 0) + 1); };
  MemoryStore.open = (...args) => { count("memory", args[1]); return originals.memory(...args); };
  GobidGroupPlanStore.open = (...args) => { count("plan", args[1]); return originals.plan(...args); };
  RoomMemory.open = (...args) => { count("rooms", args[1]); return originals.rooms(...args); };
  GobidGroupVisionStore.open = (...args) => { count("vision", args[1]); return originals.vision(...args); };
  try {
    const input = { sessionDir: dir, scopeId: "current", planScopeId: "other", projectScopes: ["other"] };
    const reader = new ContextStoreReader(dir);
    collectCandidates(input, reader);
    const packet = buildMemoryPacket(input, reader);
    for (const scope of ["current", "other"]) for (const kind of ["memory", "plan", "rooms", "vision"]) {
      assert.equal(counts.get(`${kind}/${scope}`), 1, `${kind}/${scope}`);
    }
    originals.memory(dir, "current").append({ type: "note.added", domain: "notes", subject: "new", summary: "NEW_EVENT" });
    assert.equal(buildMemoryPacket(input, reader), packet, "reader is a frozen view for this attempt");
    assert.match(buildMemoryPacket(input), /NEW_EVENT/, "a new reader sees disk changes");
  } finally {
    MemoryStore.open = originals.memory; GobidGroupPlanStore.open = originals.plan;
    RoomMemory.open = originals.rooms; GobidGroupVisionStore.open = originals.vision;
  }
}));

test("context reader: cold and invalidated snapshot read once; warm snapshot reuses cached view", () => fixture(dir => {
  seed(dir, "current");
  const original = MemoryStore.open;
  let reads = 0;
  MemoryStore.open = (...args) => { reads++; return original(...args); };
  try {
    const input = { sessionDir: dir, scopeId: "current", sharedProjectMemory: false };
    const first = loadContextStoreSnapshot(input);
    assert.equal(reads, 1);
    assert.equal(loadContextStoreSnapshot(input), first);
    assert.equal(reads, 1);
    original(dir, "current").append({ type: "note.added", domain: "notes", subject: "new", summary: "INVALIDATED_EVENT" });
    const next = loadContextStoreSnapshot(input);
    assert.notEqual(first, next);
    assert.equal(reads, 2);
    assert.match(next.packet(20000), /INVALIDATED_EVENT/);
    assert.doesNotMatch(first.packet(20000), /INVALIDATED_EVENT/);
  } finally { MemoryStore.open = original; }
}));

test("context reader: signature change discards reader and retries coherent pool plus packet", () => fixture(dir => {
  seed(dir, "current");
  const original = MemoryStore.open;
  let reads = 0;
  MemoryStore.open = (...args) => {
    const view = original(...args);
    if (++reads === 1) original(...args).append({ type: "note.added", domain: "notes", subject: "retry", summary: "RETRY_EVENT" });
    return view;
  };
  try {
    const snapshot = loadContextStoreSnapshot({ sessionDir: dir, scopeId: "current", sharedProjectMemory: false });
    assert.equal(reads, 2);
    assert.ok(snapshot.pool.some(c => c.summary === "RETRY_EVENT"));
    assert.match(snapshot.packet(20000), /RETRY_EVENT/);
  } finally { MemoryStore.open = original; }
}));

test("plan and vision readers open memory lazily and keep append identities correct", () => fixture(dir => {
  seed(dir, "current");
  const original = MemoryStore.open;
  let opens = 0;
  MemoryStore.open = (...args) => { opens++; return original(...args); };
  try {
    const plan = GobidGroupPlanStore.open(dir, "current", { strict: true });
    const vision = GobidGroupVisionStore.open(dir, "current");
    plan.castles(); vision.all();
    assert.equal(opens, 0);
    const concurrent = original(dir, "current");
    const external = concurrent.append({ type: "note.added", domain: "notes", subject: "external", summary: "External" });
    plan.mark("master", "T01", "running");
    vision.set(createVision({ taskId: "T2", goal: "Updated goal", value: "Continuity" }));
    plan.addNote("master", "T01", "Check append");
    assert.equal(opens, 2, "one writer per store, reused for further writes");
    const events = original(dir, "current").all();
    assert.equal(new Set(events.map(e => e.id)).size, events.length);
    assert.ok(events.some(e => e.id === external.id));
    assert.ok(events.some(e => e.type === "plan.task.marked"));
    assert.equal(GobidGroupPlanStore.open(dir, "current").castles()[0]?.tasks[0]?.status, "running");
    assert.equal(GobidGroupVisionStore.open(dir, "current").all().length, 2);
  } finally { MemoryStore.open = original; }
}));

test("context reader: le stanze gia' salvate con una risposta breve come titolo si leggono col titolo completato", () => fixture(dir => {
  RoomMemory.open(dir, "current").append({ room: "R1", title: "si", body: "INDICE\n1 = si\n\nOUTPUT: Il merge e' fatto. Resta il push.",
    terms: ["si"], children: [], parent: null, createdAt: 1, level: 0 });
  const reader = new ContextStoreReader(dir);
  assert.deepEqual(reader.rooms("current").map(room => room.title), ["si: Il merge e' fatto"]);
  assert.ok(reader.events("current").some(event => event.type === "room.closed" && event.summary === "si: Il merge e' fatto"));
  assert.equal(RoomMemory.open(dir, "current").frontier()[0]?.title, "si", "lo store non viene riscritto");
}));

test("context reader: una decisione salvata che non e' piu' riconosciuta esce dal contesto, non dallo store", () => fixture(dir => {
  const context = "Leggo la logica che decide quando scatta il promemoria di salvataggio.";
  const fake: DecisionEvent = { type: "decision.made", domain: "decisions", id: "D1", decision: "quando scatta il promemoria di salvataggio",
    reason: "", context, task: null, subject: "quando scatta il promemoria di salvataggio",
    summary: "quando scatta il promemoria di salvataggio", source: "assistant", createdAt: 1 };
  const real = promoteDecisions(
    [{ role: "user", content: [{ type: "text", text: "Abbiamo deciso di usare SQLite per la cache locale." }] }],
    { now: 2, startNum: 2, task: null },
  )[0]!;
  assert.equal(isRecognizedDecision(fake), false);
  assert.equal(isRecognizedDecision(real), true);
  assert.equal(isRecognizedDecision({ ...fake, context: "" }), true, "senza contesto non si giudica");
  const store = DecisionStore.open(dir, "current");
  store.appendAll([fake, real]);
  const rooms = RoomMemory.open(dir, "current");
  rooms.append(decisionToRoomRecord(fake));
  rooms.append(decisionToRoomRecord(real));
  rooms.append({ room: "R1", title: "Room", body: "Body", terms: ["room"], children: [], parent: null, createdAt: 3, level: 0 });

  const reader = new ContextStoreReader(dir);
  assert.deepEqual(reader.decisions("current").map(event => event.id), [real.id]);
  assert.deepEqual(reader.rooms("current").map(room => room.room).sort(), ["R1", real.id].sort());
  assert.ok(!reader.events("current").some(event => event.subject === "D1"));
  const summaries = collectCandidates({ sessionDir: dir, scopeId: "current" }).map(candidate => candidate.summary);
  assert.ok(!summaries.includes(fake.summary));
  assert.ok(summaries.some(summary => /SQLite/i.test(summary)));
  assert.equal(DecisionStore.open(dir, "current").count(), 2, "lo store resta append-only");
}));
