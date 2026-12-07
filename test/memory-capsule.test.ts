import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { normalizeCandidate, type ContextCandidate } from "../src/gobidgroup/context-candidate.js";
import { ContextSearchIndex } from "../src/gobidgroup/context-search-index.js";
import { openMemoryCapsule, type MemoryCapsule } from "../src/gobidgroup/memory-capsule.js";
import { capsuleRecall, capsuleTopics } from "../src/gobidgroup/memory-capsule-recall.js";
import { invalidateContextSnapshots, loadContextStoreSnapshot } from "../src/gobidgroup/context-snapshot.js";
import { MemoryStore } from "../src/gobidgroup/memory-store.js";
import { closeCapsules, safeCapsuleRecall, syncedCapsule } from "../src/gobidgroup/context-capsule-store.js";

function topic(name: string, detail: string, prefix: string): ContextCandidate[] {
  const root = normalizeCandidate({
    id: `${prefix}/T1`, kind: "task", subject: `${name} :: board`,
    summary: `${name} serve per vedere i task del team`, terms: name.split(" "), links: [`${prefix}/T1/S1`],
  });
  const step = normalizeCandidate({
    id: `${prefix}/T1/S1`, kind: "task", subject: `${name} :: dettaglio`,
    summary: detail, terms: detail.split(" "), links: [root.id],
  });
  return [root, step];
}

function withCapsule(fn: (capsule: MemoryCapsule, path: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), "capsula-test-"));
  const path = join(dir, "memoria.talosmem");
  const capsule = openMemoryCapsule(path);
  try { if (capsule) fn(capsule, path); } finally { capsule?.close(); rmSync(dir, { recursive: true, force: true }); }
}

function ftsRows(capsule: MemoryCapsule): number {
  return (capsule.sql("SELECT count(*) AS n FROM candidates_fts").get() as { n: number }).n;
}

const POOL = [...topic("task project", "porta database 5433", "A"), ...topic("olympus sprint", "porta database 5444", "B")];

test("capsula: fotogramma chiave, riapertura e recall che segue il grafo", () => withCapsule((capsule, path) => {
  assert.equal(capsule.sync(POOL, "firma-1", new ContextSearchIndex(POOL)).frame, "key");
  capsule.close();
  const reopened = openMemoryCapsule(path)!;
  try {
    assert.equal(reopened.count(), 4);
    assert.equal(reopened.signature(), "firma-1");
    assert.equal(reopened.sync(POOL, "firma-1").frame, "none");
    const out = capsuleRecall(reopened, "task project porta database", { limit: 3 });
    const ids = out.results.map((r) => r.candidate.id);
    assert.ok(ids.includes("A/T1/S1"), "il passo arriva dal grafo");
    const other = ids.indexOf("B/T1/S1");
    assert.ok(other < 0 || ids.indexOf("A/T1/S1") < other);
    assert.equal(capsuleTopics(reopened, "task project")[0]?.label.startsWith("task project"), true);
  } finally { reopened.close(); }
}));

test("capsula: delta di aggiunta nel cluster giusto e parola rara", () => withCapsule((capsule) => {
  capsule.sync(POOL, "f1", new ContextSearchIndex(POOL));
  const extra = normalizeCandidate({ id: "A/T1/S2", kind: "task", subject: "task project :: dettaglio", summary: "chiave zebrastrada ruotata", terms: ["zebrastrada"], links: ["A/T1"] });
  const result = capsule.sync([...POOL, extra], "f2");
  assert.equal(result.frame, "delta");
  assert.equal(result.added, 1);
  assert.equal(capsule.count(), 5);
  assert.equal(capsuleRecall(capsule, "zebrastrada", { limit: 3 }).results[0]?.candidate.id, "A/T1/S2");
  const clusterOf = (id: string) => (capsule.sql("SELECT cluster FROM candidates WHERE id = ?").get(id) as { cluster: number }).cluster;
  assert.equal(clusterOf("A/T1/S2"), clusterOf("A/T1"), "il link porta nel cluster del task");
}));

test("capsula: una modifica non lascia righe orfane nell'indice", () => withCapsule((capsule) => {
  capsule.sync(POOL, "f1", new ContextSearchIndex(POOL));
  const changed = POOL.map((c) => c.id === "B/T1/S1" ? { ...c, summary: "pipeline rollback", terms: ["pipeline", "rollback"] } : c);
  assert.equal(capsule.sync(changed, "f2").changed, 1);
  assert.equal(ftsRows(capsule), capsule.count());
  assert.ok(!capsuleRecall(capsule, "5444", { limit: 5 }).results.some((r) => r.candidate.id === "B/T1/S1"), "il testo vecchio non si trova piu'");
  assert.equal(capsuleRecall(capsule, "rollback", { limit: 5 }).results[0]?.candidate.id, "B/T1/S1");
}));

test("capsula: rimozione e cluster vuoto eliminato", () => withCapsule((capsule) => {
  capsule.sync(POOL, "f1", new ContextSearchIndex(POOL));
  const clustersBefore = (capsule.sql("SELECT count(*) AS n FROM clusters").get() as { n: number }).n;
  const result = capsule.sync(POOL.filter((c) => !c.id.startsWith("B/")), "f2");
  assert.equal(result.removed, 2);
  assert.equal(capsule.count(), 2);
  assert.equal(ftsRows(capsule), 2);
  assert.equal((capsule.sql("SELECT count(*) AS n FROM clusters").get() as { n: number }).n, clustersBefore - 1);
  assert.equal((capsule.sql("SELECT count(*) AS n FROM edges e LEFT JOIN candidates c ON c.row = e.dst WHERE c.row IS NULL").get() as { n: number }).n, 0);
}));

test("capsula: un link verso un id che arriva dopo diventa un arco", () => withCapsule((capsule) => {
  const parent = normalizeCandidate({ id: "D1", kind: "decision", subject: "login", summary: "usare pkce per il login", terms: ["pkce"], links: ["F9"] });
  const filler = Array.from({ length: 40 }, (_, i) => normalizeCandidate({ id: `N${i}`, kind: "note", subject: `nota ${i}`, summary: `riempitivo ${i}` }));
  capsule.sync([parent, ...filler], "f1", new ContextSearchIndex([parent, ...filler]));
  const child = normalizeCandidate({ id: "F9", kind: "file", subject: "src/auth/callback.ts", summary: "gestore callback", terms: ["callback"] });
  capsule.sync([parent, ...filler, child], "f2");
  const ids = capsuleRecall(capsule, "pkce", { limit: 5 }).results.map((r) => r.candidate.id);
  assert.deepEqual(ids.slice(0, 2), ["D1", "F9"]);
  assert.equal((capsule.sql("SELECT count(*) AS n FROM pending").get() as { n: number }).n, 0);
}));

test("snapshot con TALOS_MEMORY_CAPSULE=1: il file sta nella cartella della sessione e risponde", () => {
  const previous = process.env["TALOS_MEMORY_CAPSULE"];
  process.env["TALOS_MEMORY_CAPSULE"] = "1";
  const dir = mkdtempSync(join(tmpdir(), "talos-capsula-snap-"));
  try {
    invalidateContextSnapshots();
    const store = MemoryStore.open(dir, "s-cap");
    store.append({ type: "note.added", domain: "notes", subject: "task project", summary: "task project serve per vedere i task del team", payload: { text: "board" } });
    const snapshot = loadContextStoreSnapshot({ sessionDir: dir, scopeId: "s-cap" });
    const ranked = snapshot.retrieve("task project team", 5);
    assert.ok(ranked.length > 0);
    assert.equal(snapshot.topics?.("task project")[0]?.size, 1);
    const probe = openMemoryCapsule(join(dir, "probe.talosmem"));
    probe?.close();
    if (probe) {
      assert.ok(existsSync(join(dir, "s-cap")) && readdirSync(join(dir, "s-cap")).some((name) => name.endsWith(".talosmem")));
    }
  } finally {
    invalidateContextSnapshots();
    if (previous === undefined) delete process.env["TALOS_MEMORY_CAPSULE"]; else process.env["TALOS_MEMORY_CAPSULE"] = previous;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("capsula su disco: stessi store ma candidati diversi (filtri cambiati dopo un riavvio) si riallinea", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-capsula-filtri-"));
  const path = join(dir, "s", "memoria.talosmem");
  const now = Date.now();
  const kept = normalizeCandidate({ id: "E1", kind: "note", subject: "porta database", summary: "porta database 5433",
    terms: ["porta", "database"], createdAt: now });
  const filtered = normalizeCandidate({ id: "E2", kind: "file", domain: "code", subject: "src/a.ts#v",
    summary: "added const porta database locale", terms: ["porta", "database", "locale"], createdAt: now });
  const ids = (capsule: NonNullable<ReturnType<typeof syncedCapsule>>) =>
    (safeCapsuleRecall(capsule, "porta database", 10) ?? []).map((row) => row.candidate.id).sort();
  try {
    closeCapsules();
    const before = syncedCapsule(path, [kept, filtered], "firma-store");
    if (!before) return;
    assert.deepEqual(ids(before), ["E1", "E2"]);
    closeCapsules();
    const after = syncedCapsule(path, [kept], "firma-store");
    assert.ok(after);
    assert.deepEqual(ids(after), ["E1"], "il candidato filtrato non resta nella capsula");
    assert.equal(after.sync([kept], after.signature()).frame, "none");
  } finally {
    closeCapsules();
    rmSync(dir, { recursive: true, force: true });
  }
});
