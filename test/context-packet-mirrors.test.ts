import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RoomMemory, type RoomRecord } from "../src/gobidgroup/room-memory.js";
import { MemoryStore, type MemoryEvent } from "../src/gobidgroup/memory-store.js";
import { buildMemoryPacket } from "../src/gobidgroup/memory-packet.js";
import { packetEventsWithoutMirrors } from "../src/gobidgroup/context-packet-mirrors.js";
import { compileContext } from "../src/gobidgroup/context-window-compiler.js";
import { loadContextStoreSnapshot, invalidateContextSnapshots } from "../src/gobidgroup/context-snapshot.js";

const room: RoomRecord = { room: "R1", title: "Unique room", body: "Verified body", terms: ["unique"],
  level: 0, children: [], parent: null, createdAt: 100 };
const event: MemoryEvent = { id: "E1", type: "room.closed", domain: "rooms", subject: room.room,
  summary: room.title, body: room.body, terms: room.terms, links: [], payload: { room }, createdAt: room.createdAt };
const scoped = (value: MemoryEvent, scopeId = "current") => ({ scopeId, value });
const displayed = [{ scopeId: "current", value: room }];
function fixture(run: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), "talos-packet-mirror-"));
  try { run(dir); } finally { invalidateContextSnapshots(); rmSync(dir, { recursive: true, force: true }); }
}

test("packet mirrors: only exact generated copies of displayed rooms are removed, input unchanged", () => {
  const before = JSON.stringify({ event, room });
  assert.deepEqual(packetEventsWithoutMirrors([scoped(event)], displayed), []);
  const variants: readonly MemoryEvent[] = [
    { ...event, type: "external.room" }, { ...event, domain: "notes" },
    { ...event, body: "Different body" }, { ...event, summary: "Other summary" },
    { ...event, subject: "R2" }, { ...event, createdAt: 101 },
    { ...event, terms: ["other"] }, { ...event, payload: { room, trust: "high" } },
    { ...event, payload: { room, dependency: true } }, { ...event, payload: { room, status: "archived" } },
    { ...event, payload: { room: { ...room, attachments: [{ id: "a".repeat(64), mime: "image/png", bytes: 4 }] } } },
    { ...event, links: [{ rel: "contains", target: "R2", domain: "rooms" }] },
  ];
  for (const variant of variants) assert.deepEqual(packetEventsWithoutMirrors([scoped(variant)], displayed), [scoped(variant)]);
  assert.deepEqual(packetEventsWithoutMirrors([scoped(event, "other")], displayed), [scoped(event, "other")]);
  assert.deepEqual(packetEventsWithoutMirrors([scoped(event)], []), [scoped(event)]);
  assert.equal(JSON.stringify({ event, room }), before);
});

test("packet mirrors: linked identities survive local and qualified cross-scope references", () => {
  for (const [scope, target] of [["current", "E1"], ["other", "current::E1"]] as const) {
    const reference = scoped({ ...event, id: "E2", domain: "notes", links: [{ rel: "proof", target, domain: "rooms" }] }, scope);
    const events = [scoped(event), reference];
    assert.deepEqual(packetEventsWithoutMirrors(events, displayed), events);
  }
});

test("packet mirrors: real local and project packets save tokens without altering storage or retrieval", () => fixture(dir => {
  RoomMemory.open(dir, "current").append(room);
  const path = join(dir, "current.jsonl");
  const before = readFileSync(path, "utf8");
  const input = { sessionDir: dir, scopeId: "current", sharedProjectMemory: false };
  const snapshot = loadContextStoreSnapshot(input);
  assert.equal(snapshot.pool.filter(c => c.kind === "room").length, 2);
  const packet = snapshot.packet(20000);
  assert.match(packet, /@frontiera\[R1\]/);
  assert.doesNotMatch(packet, /type=room.closed/);
  assert.match(buildMemoryPacket({ sessionDir: dir, scopeId: "child", projectScopes: ["current"] }), /@project_frontiera\[current\/R1\]/);
  assert.doesNotMatch(buildMemoryPacket({ sessionDir: dir, scopeId: "child", projectScopes: ["current"] }), /type=room.closed/);
  for (const capsuleMarket of [false, true]) {
    const compiled = compileContext({ ...input, snapshot, userText: "Unique room", capsuleMarket, totalTokens: 20000, thresholds: { high: 0, mid: 0 } });
    assert.equal(compiled.report.cleaned.filter(c => c.kind === "room").length, 1);
    assert.doesNotMatch(compiled.pack, /type=room.closed/);
    assert.ok(compiled.report.ok);
  }
  assert.equal(readFileSync(path, "utf8"), before);
  assert.equal(MemoryStore.open(dir, "current").all().length, 1);
}));

test("packet mirrors: omitted frontier rooms and older independent events retain their slots", () => fixture(dir => {
  const memory = MemoryStore.open(dir, "current");
  memory.append({ type: "note.added", domain: "notes", subject: "important", summary: "OLDER_INDEPENDENT_NOTE", createdAt: 0 });
  const rooms = RoomMemory.open(dir, "current", 100);
  for (let i = 1; i <= 14; i++) rooms.append({ ...room, room: `R${i}`, title: `Room ${i}`, createdAt: i });
  const packet = buildMemoryPacket({ sessionDir: dir, scopeId: "current", projectScopes: [], recentLimit: 20 });
  assert.match(packet, /OLDER_INDEPENDENT_NOTE/);
  assert.match(packet, /subject=R2, summary="Room 2"/, "R2 is not in the selected frontier");
  assert.doesNotMatch(packet, /subject=R14, summary=/);
  const project = buildMemoryPacket({ sessionDir: dir, scopeId: "child", projectScopes: ["current"], recentLimit: 20 });
  assert.match(project, /subject=R12, summary=/, "only last two project rooms are displayed");
  assert.doesNotMatch(project, /subject=R14, summary=/);
}));
