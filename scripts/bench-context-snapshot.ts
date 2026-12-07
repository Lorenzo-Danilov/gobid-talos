import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir, cpus } from "node:os";
import { join } from "node:path";

const tree = process.argv.includes("--dist") ? "dist" : "src";
const ext = tree === "dist" ? "js" : "ts";
const { loadContextStoreSnapshot, invalidateContextSnapshots } = await import(`../${tree}/gobidgroup/context-snapshot.${ext}`) as typeof import("../src/gobidgroup/context-snapshot.js");
const { MemoryStore } = await import(`../${tree}/gobidgroup/memory-store.${ext}`) as typeof import("../src/gobidgroup/memory-store.js");
const { GobidGroupPlanStore } = await import(`../${tree}/gobidgroup/plan-store.${ext}`) as typeof import("../src/gobidgroup/plan-store.js");
const { RoomMemory } = await import(`../${tree}/gobidgroup/room-memory.${ext}`) as typeof import("../src/gobidgroup/room-memory.js");
const { GobidGroupVisionStore } = await import(`../${tree}/gobidgroup/vision.${ext}`) as typeof import("../src/gobidgroup/vision.js");
const dir = mkdtempSync(join(tmpdir(), "talos-snapshot-bench-"));
const rooms = Array.from({ length: 8 }, (_, i) => ({ room: `R${i + 1}`, level: 0, title: `Parser checkpoint ${i + 1}`,
  body: `Verified parser ${i + 1}: ${"assert result; ".repeat(12)}`, terms: ["parser"], children: [], parent: null, createdAt: 1001 + i }));
const task = { id: "T01", bit: 0, title: "Check parser", status: "completed" };
const history = Array.from({ length: 1000 }, (_, i) => ({ id: `E${i + 1}`, type: "plan.task.marked", domain: "plan",
  subject: "master/T01", summary: "running: Check parser", body: "History ".repeat(30), terms: ["parser"], links: [], payload: { task }, createdAt: i }));
const mirrors = rooms.map((room, i) => ({ id: `E${1001 + i}`, type: "room.closed", domain: "rooms", subject: room.room,
  summary: room.title, body: room.body, terms: room.terms, links: [], payload: { room }, createdAt: room.createdAt }));
const events = [...history, ...mirrors];
const data = events.map(e => JSON.stringify(e)).join("\n") + "\n";
const originals = { memory: MemoryStore.open, plan: GobidGroupPlanStore.open, rooms: RoomMemory.open, vision: GobidGroupVisionStore.open };
let opens: Record<string, number> = {};
function count(kind: string): void { opens[kind] = (opens[kind] ?? 0) + 1; }
function measure(name: string, run: () => void) {
  const iterations = 10;
  for (let i = 0; i < 3; i++) run();
  const samples = Array.from({ length: 7 }, () => {
    const start = performance.now();
    for (let i = 0; i < iterations; i++) run();
    return performance.now() - start;
  }).sort((a, b) => a - b);
  return { name, iterations, medianWallMs: samples[3] };
}
try {
  writeFileSync(join(dir, "current.memory.events.jsonl"), data, "utf8");
  writeFileSync(join(dir, "current.rooms.jsonl"), rooms.map(r => JSON.stringify(r)).join("\n") + "\n", "utf8");
  writeFileSync(join(dir, "current.castle.json"), JSON.stringify({ castles: [{ slug: "master", title: "Parser", maskTarget: "0x0001", tasks: [task] }] }), "utf8");
  writeFileSync(join(dir, "current.vision.json"), "{}", "utf8");
  MemoryStore.open = (...args) => { count("events"); return originals.memory(...args); };
  GobidGroupPlanStore.open = (...args) => { count("plan"); return originals.plan(...args); };
  RoomMemory.open = (...args) => { count("rooms"); return originals.rooms(...args); };
  GobidGroupVisionStore.open = (...args) => { count("vision"); return originals.vision(...args); };
  const input = { sessionDir: dir, scopeId: "current", sharedProjectMemory: false };
  const first = loadContextStoreSnapshot(input);
  const coldOpens = { ...opens }; opens = {};
  assert.equal(loadContextStoreSnapshot(input), first);
  const warmOpens = { ...opens }; opens = {};
  writeFileSync(join(dir, "current.memory.events.jsonl"), data + JSON.stringify({ ...history[0], id: "E2000", summary: "Invalidation" }) + "\n", "utf8");
  assert.notEqual(loadContextStoreSnapshot(input), first);
  const invalidatedOpens = { ...opens };
  const uniqueRoomBodies = new Set(first.pool.filter(c => c.kind === "room").map(c => c.body)).size;
  assert.equal(uniqueRoomBodies, 8);
  const packet = first.packet(20000);
  const mirrorRows = mirrors.map(e => `@evento[current/${e.id}]: type=${e.type}, domain=${e.domain}, subject=${e.subject}, summary="${e.summary}"`);
  const legacyPacket = packet.replace("@eventi[vuoti]: nessun evento recente", [...mirrorRows].reverse().join("\n"));
  console.log(JSON.stringify({ tree, runtime: process.version, bun: process.versions["bun"], cpu: cpus()[0]?.model,
    fixture: { historicalEvents: history.length, rooms: rooms.length, logBytes: Buffer.byteLength(data) },
    opens: { cold: coldOpens, warm: warmOpens, invalidated: invalidatedOpens },
    packet: { chars: packet.length, estimatedTokens: Math.ceil(packet.length / 4), roomEventRows: packet.split("\n").filter(l => l.includes("type=room.closed")).length },
    mirrorRenderingComparison: { oldEstimatedTokens: Math.ceil(legacyPacket.length / 4), currentEstimatedTokens: Math.ceil(packet.length / 4), method: "same packet with generated mirror rows restored; not a historical runtime benchmark" },
    uniqueRoomBodies,
    measurements: [
      measure("snapshot-cold-cache", () => { invalidateContextSnapshots(); loadContextStoreSnapshot(input); }),
      measure("snapshot-warm-cache", () => { loadContextStoreSnapshot(input); }),
    ],
  }, null, 2));
} finally {
  MemoryStore.open = originals.memory; GobidGroupPlanStore.open = originals.plan;
  RoomMemory.open = originals.rooms; GobidGroupVisionStore.open = originals.vision;
  invalidateContextSnapshots(); rmSync(dir, { recursive: true, force: true });
}
