import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, appendFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  invalidateContextSnapshots,
  loadContextStoreSnapshot,
  storeSignature,
} from "../src/gobidgroup/context-snapshot.js";
import { compileContext } from "../src/gobidgroup/context-window-compiler.js";
import { MemoryStore } from "../src/gobidgroup/memory-store.js";
import { GobidGroupPlanStore } from "../src/gobidgroup/plan-store.js";

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), "talos-snapshot-"));
}

function seedStore(dir: string, scope: string, subjects: readonly string[]): void {
  const store = MemoryStore.open(dir, scope);
  for (const subject of subjects) {
    store.append({
      type: "note.added",
      domain: "notes",
      subject,
      summary: `nota su ${subject}`,
      payload: { text: `dettaglio di ${subject}` },
    });
  }
}

test("snapshot: la stessa firma restituisce lo stesso pool senza rileggere", () => {
  invalidateContextSnapshots();
  const dir = tempDir();
  seedStore(dir, "s-1", ["ranking", "freshness"]);

  const first = loadContextStoreSnapshot({ sessionDir: dir, scopeId: "s-1" });
  const second = loadContextStoreSnapshot({ sessionDir: dir, scopeId: "s-1" });

  assert.ok(first.pool.length > 0, "il pool deve contenere i candidati dello store");
  assert.equal(second.pool, first.pool, "pool riusato per identita' quando la firma non cambia");
  assert.equal(second, first, "lo snapshot in cache viene riusato tal quale");
});

test("snapshot: una scrittura sugli store invalida la firma e ricostruisce il pool", () => {
  invalidateContextSnapshots();
  const dir = tempDir();
  seedStore(dir, "s-2", ["ranking"]);

  const before = loadContextStoreSnapshot({ sessionDir: dir, scopeId: "s-2" });
  const signatureBefore = storeSignature(dir);
  seedStore(dir, "s-2", ["recency"]);
  const signatureAfter = storeSignature(dir);
  const after = loadContextStoreSnapshot({ sessionDir: dir, scopeId: "s-2" });

  assert.notEqual(signatureAfter, signatureBefore, "un append cambia la firma degli store");
  assert.notEqual(after, before, "snapshot ricostruito dopo la scrittura");
  assert.ok(after.pool.length > before.pool.length, "il nuovo evento entra nel pool");
});

test("snapshot: memoizza il Memory Packet per tetto di caratteri e il retrieval per query", () => {
  invalidateContextSnapshots();
  const dir = tempDir();
  seedStore(dir, "s-3", ["ranking", "freshness", "recall"]);
  const snapshot = loadContextStoreSnapshot({ sessionDir: dir, scopeId: "s-3" });

  assert.equal(snapshot.packet(4_000), snapshot.packet(4_000), "packet stabile per lo stesso tetto");
  assert.equal(
    snapshot.retrieve("ranking", 40),
    snapshot.retrieve("ranking", 40),
    "retrieval riusato per identita' sulla stessa query",
  );
  assert.notEqual(
    snapshot.retrieve("ranking", 40),
    snapshot.retrieve("freshness", 40),
    "query diverse producono ranking distinti",
  );
});

test("snapshot: compileContext produce lo stesso pack con e senza snapshot iniettato", () => {
  invalidateContextSnapshots();
  const dir = tempDir();
  seedStore(dir, "s-4", ["ranking", "freshness"]);
  const now = 1_700_000_000_000;
  const input = { sessionDir: dir, scopeId: "s-4", userText: "sistema il ranking", now };

  const withoutSnapshot = compileContext(input);
  const snapshot = loadContextStoreSnapshot({ sessionDir: dir, scopeId: "s-4" });
  const withSnapshot = compileContext({ ...input, snapshot });

  assert.equal(withSnapshot.pack, withoutSnapshot.pack, "il pack non dipende da come si legge lo store");
  assert.equal(withSnapshot.tokensUsed, withoutSnapshot.tokensUsed);
});

test("compiler: la control lane include i task aperti solo quando il piano e' vincolante", () => {
  invalidateContextSnapshots();
  const dir = tempDir();
  GobidGroupPlanStore.open(dir, "control").setCastle("master", "Migrazione", ["PROVA-IRRIPETIBILE completa lo schema"]);
  const base = { sessionDir: dir, scopeId: "control", userText: "dimmi ciao", now: 1_700_000_000_000 };

  const unrelated = compileContext(base).pack.match(/\[CONTROL_LANE\]([\s\S]*?)\[\/CONTROL_LANE\]/)?.[1] ?? "";
  const continuing = compileContext({ ...base, nextAction: "prosegui il piano aperto" }).pack
    .match(/\[CONTROL_LANE\]([\s\S]*?)\[\/CONTROL_LANE\]/)?.[1] ?? "";

  assert.doesNotMatch(unrelated, /PROVA-IRRIPETIBILE/, "un vecchio piano non deve contaminare una richiesta indipendente");
  assert.match(continuing, /master\/T01\/task/);
  assert.match(continuing, /PROVA-IRRIPETIBILE/);
});

test("snapshot: firma vuota su directory inesistente, nessuna cache e nessun errore", () => {
  invalidateContextSnapshots();
  const dir = join(tempDir(), "mai-creata");
  assert.equal(storeSignature(dir), "", "senza directory non c'e' firma da confrontare");
  const snapshot = loadContextStoreSnapshot({ sessionDir: dir, scopeId: "s-5" });
  assert.equal(snapshot.signature, "");
  assert.deepEqual(snapshot.pool, []);
  assert.equal(snapshot.packet(2_000), "");
});

test("snapshot: la firma copre anche i frame del Context Fabric", () => {
  invalidateContextSnapshots();
  const dir = tempDir();
  seedStore(dir, "s-6", ["ranking"]);
  const before = storeSignature(dir);
  const fabricDir = join(dir, "context-fabric");
  mkdirSync(fabricDir, { recursive: true });
  writeFileSync(join(fabricDir, "s-6.json"), "{}\n", "utf8");
  assert.notEqual(storeSignature(dir), before, "un frame nuovo cambia il working set di progetto");
});

test("snapshot: un file corrotto non rompe la raccolta", () => {
  invalidateContextSnapshots();
  const dir = tempDir();
  seedStore(dir, "s-7", ["ranking"]);
  appendFileSync(join(dir, "s-7.memory.events.jsonl"), "{ questo non e' json\n", "utf8");
  const snapshot = loadContextStoreSnapshot({ sessionDir: dir, scopeId: "s-7" });
  assert.ok(Array.isArray(snapshot.pool), "il pool resta una lista anche con righe illeggibili");
});

for (const indexed of [true, false]) {
  test(`sessions stay isolated while a peer writes, indexed=${indexed}`, () => {
    invalidateContextSnapshots();
    const dir = tempDir();
    seedStore(dir, "one", ["private_alpha"]);
    seedStore(dir, "two", ["private_beta"]);
    const fabricDir = join(dir, "context-fabric");
    mkdirSync(fabricDir, { recursive: true });
    for (const scope of ["one", "two"]) writeFileSync(join(fabricDir, scope + ".json"), JSON.stringify({
      projectKey: "shared-repo", updatedAt: 1000, receipt: { memoryScopeId: scope },
    }));
    const input = { sessionDir: dir, scopeId: "one", projectKey: "shared-repo", indexed };
    const one = loadContextStoreSnapshot(input);
    assert.ok(one.pool.every(c => c.scopeId === "one"));
    assert.ok(!one.packet(12000).includes("private_beta"));
    seedStore(dir, "two", ["peer_update"]);
    assert.equal(loadContextStoreSnapshot(input), one, "peer writes must not rebuild this session index");
    const fresh = loadContextStoreSnapshot({ ...input, scopeId: "new" });
    assert.equal(fresh.pool.length, 0);
    assert.equal(fresh.packet(12000), "");
    const shared = loadContextStoreSnapshot({ ...input, sharedProjectMemory: true });
    assert.ok(shared.pool.some(c => c.scopeId === "two"));
    assert.equal(loadContextStoreSnapshot(input), one, "shared cache must not replace isolated cache");
  });
}
