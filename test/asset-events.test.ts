import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AssetStore } from "../src/backend/assets.js";
import {
  InMemoryAssetSink,
  RoomMemoryAssetSink,
  formatAssetEventRecord,
  type AssetEvent,
} from "../src/backend/asset-events.js";
import { RoomMemory } from "../src/gobidgroup/room-memory.js";

function tmp(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

test("create emette asset.uploaded sul sink (con e senza task)", () => {
  const dir = tmp("talos-aev-");
  try {
    const sink = new InMemoryAssetSink();
    const store = AssetStore.open(dir, sink);

    const a = store.create("v1", "u1", { kind: "snippet", name: "a.ts", snippet: "x" });
    store.create("v1", "u1", { kind: "image", name: "b.png", data: Buffer.from([1]) }, "task-7");

    const up = sink.ofType("asset.uploaded");
    assert.equal(up.length, 2);
    assert.equal(up[0]!.asset.id, a.id);
    assert.equal(up[0]!.taskId, undefined);
    assert.equal(up[1]!.taskId, "task-7");
    assert.equal(up[1]!.relation, "appartiene");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("linkToTask/recordAnalysis/addVersion emettono i rispettivi eventi", () => {
  const dir = tmp("talos-aev-");
  try {
    const sink = new InMemoryAssetSink();
    const store = AssetStore.open(dir, sink);
    const a = store.create("v1", "u1", { kind: "file", name: "doc.pdf", data: Buffer.from("pdf") });

    store.linkToTask(a.id, "u1", "task-42", "fonte");
    store.recordAnalysis(a.id, "u1", "estratte 3 pagine, lingua italiana", "task-42");
    store.addVersion(a.id, "u1", "v2", "ricaricato corretto");

    const linked = sink.ofType("asset.linked");
    const analyzed = sink.ofType("asset.analyzed");
    const versioned = sink.ofType("asset.versioned");

    assert.equal(linked.length, 1);
    assert.equal(linked[0]!.taskId, "task-42");
    assert.equal(linked[0]!.relation, "fonte");

    assert.equal(analyzed.length, 1);
    assert.match(analyzed[0]!.analysis ?? "", /3 pagine/);

    assert.equal(versioned.length, 1);
    assert.equal(versioned[0]!.version, "v2");

    assert.deepEqual([...store.versionsOf(a.id, "u1")], ["v2"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("formatAssetEventRecord produce un record Danilov indicizzato e collegato al task", () => {
  const event: AssetEvent = {
    type: "asset.linked",
    asset: {
      id: "asset_x", visionId: "v1", userId: "u1", kind: "image",
      name: "copertina.png", mime: "image/png", size: 1234, createdAt: 1,
    },
    taskId: "task-9",
    relation: "copertina",
    at: 2,
  };
  const rec = formatAssetEventRecord("asset-R1", event);
  assert.equal(rec.level, 0);
  assert.equal(rec.room, "asset-R1");
  assert.ok(rec.terms.includes("asset"));
  assert.ok(rec.terms.includes("copertina.png") || rec.terms.includes("copertina"));
  assert.match(rec.body, /asset\.linked/);
  assert.match(rec.body, /task-9/);
  assert.match(rec.body, /recall/);
});

test("RoomMemoryAssetSink: eventi indicizzati e richiamabili via recall (search + byRooms)", () => {
  const dir = tmp("talos-aev-rm-");
  try {
    const sessionDir = join(dir, "sessions");
    const sink = RoomMemoryAssetSink.open(sessionDir, "assets");
    const store = AssetStore.open(dir, sink);

    const a = store.create("v1", "u1", {
      kind: "file", name: "bilancio-2024.csv", data: Buffer.from("a,b"),
      description: "report finanziario annuale",
    }, "task-100");
    store.recordAnalysis(a.id, "u1", "rilevati 12 KPI trimestrali", "task-100");

    const mem = RoomMemory.open(sessionDir, "assets");
    assert.ok(mem.count() >= 2, "almeno upload + analisi");

    const hits = mem.search("bilancio", 5);
    assert.ok(hits.length >= 1);
    assert.match(hits[0]!.record.body, /bilancio-2024\.csv/);

    const kpi = mem.search("kpi trimestrali", 5);
    assert.ok(kpi.some((h) => /KPI/i.test(h.record.body)));

    const byId = mem.byRooms(["asset-R1"]);
    assert.equal(byId.length, 1);
    assert.match(byId[0]!.body, /asset\.uploaded/);

    assert.ok(mem.search("task-100", 5).length >= 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("sink che lancia non rompe l'operazione (best-effort)", () => {
  const dir = tmp("talos-aev-err-");
  try {
    const store = AssetStore.open(dir, {
      emit() { throw new Error("boom"); },
    });
    const a = store.create("v1", "u1", { kind: "snippet", name: "ok", snippet: "1" });
    assert.equal(a.kind, "snippet");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
