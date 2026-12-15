import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RoomMemory, formatRoomRecord, type RoomRecord } from "../src/gobidgroup/room-memory.js";
import {
  RoomGraph,
  affinity,
  clusterByAffinity,
  roomClusterLabel,
  edgesOf,
  filesOf,
  roomEdges,
  topTerms,
} from "../src/gobidgroup/room-graph.js";
import type { Message } from "../src/core/types.js";

function turn(prompt: string, file: string, tool = "edit_file"): Message[] {
  return [
    { role: "user", content: [{ type: "text", text: prompt }] },
    { role: "assistant", content: [{ type: "tool_call", id: "c1", name: tool, input: { path: file } }] },
    { role: "tool", content: [{ type: "tool_result", callId: "c1", output: `ok ${file}`, isError: false }] },
    { role: "assistant", content: [{ type: "text", text: `fatto: ${prompt}` }] },
  ];
}

function record(over: Partial<RoomRecord>): RoomRecord {
  return {
    room: "R1", level: 0, title: "", terms: [], body: "", children: [], parent: null, createdAt: 0,
    ...over,
  };
}

test("room-graph: gli archi normalizzano i path e non si duplicano", () => {
  const edges = roomEdges(["src\\auth\\totp.ts", "./src/auth/totp.ts", "src/db/pool.ts"], ["edit_file", "edit_file"]);
  const files = edges.filter((e) => e.kind === "file").map((e) => e.target);
  assert.deepEqual(files, ["src/auth/totp.ts", "src/db/pool.ts"]);
  assert.equal(edges.filter((e) => e.kind === "tool").length, 1);
});

test("room-graph: formatRoomRecord scrive gli archi del turno", () => {
  const rec = formatRoomRecord("R1", turn("sistema il TOTP", "src/auth/totp.ts"), 1);
  assert.deepEqual([...filesOf(rec)], ["src/auth/totp.ts"]);
  assert.ok(edgesOf(rec).some((e) => e.kind === "tool" && e.target === "edit_file"));
});

test("room-graph: uno store vecchio senza archi li ricava dal corpo", () => {
  const legacy = record({
    body: "DEFINIZIONI\n@tool[R1.1]: read_file(src/auth/totp.ts) -> ok\n@file[R1.1]: src/auth/totp.ts",
  });
  assert.equal(legacy.edges, undefined);
  assert.deepEqual([...filesOf(legacy)], ["src/auth/totp.ts"]);
  assert.ok(edgesOf(legacy).some((e) => e.kind === "tool" && e.target === "read_file"));
});

test("room-graph: il vicinato attraversa i file condivisi, ordinato per forza", () => {
  const rooms = [
    formatRoomRecord("R1", turn("rotazione refresh", "src/auth/oauth.ts"), 1),
    formatRoomRecord("R2", turn("lockout progressivo", "src/auth/oauth.ts"), 2),
    formatRoomRecord("R3", turn("tema scuro", "src/ui/theme.css"), 3),
  ];
  const graph = RoomGraph.build(rooms);
  assert.deepEqual([...graph.roomsTouching("src/auth/oauth.ts")], ["R1", "R2"]);
  const neighbors = graph.neighbors("R1");
  assert.equal(neighbors.length, 1);
  assert.equal(neighbors[0]?.room, "R2");
  assert.deepEqual([...(neighbors[0]?.via ?? [])], ["src/auth/oauth.ts"]);
  assert.deepEqual([...graph.neighbors("R3")], []);
});

test("room-graph: affinita' simmetrica, nulla fra insiemi disgiunti", () => {
  const a = formatRoomRecord("R1", turn("rotazione refresh token", "src/auth/oauth.ts"), 1);
  const b = formatRoomRecord("R2", turn("rotazione refresh token", "src/auth/oauth.ts"), 2);
  const c = formatRoomRecord("R3", turn("tema scuro contrasto", "src/ui/theme.css"), 3);
  assert.equal(affinity(a, b), affinity(b, a));
  assert.ok(affinity(a, b) > affinity(a, c));
  assert.ok(affinity(a, c) < 0.1);
  const d = formatRoomRecord("R4", turn("tema scuro contrasto", "src/ui/theme.css", "bash"), 4);
  assert.equal(affinity(a, d), 0);
});

test("room-graph: clusterByAffinity forma gruppi coesi di dimensione esatta", () => {
  const nodes = [
    formatRoomRecord("R1", turn("refresh token oauth", "src/auth/oauth.ts"), 1),
    formatRoomRecord("R2", turn("tema scuro card", "src/ui/theme.css"), 2),
    formatRoomRecord("R3", turn("lockout login oauth", "src/auth/oauth.ts"), 3),
    formatRoomRecord("R4", turn("contrasto card scuro", "src/ui/theme.css"), 4),
  ];
  const groups = clusterByAffinity(nodes, 2);
  assert.equal(groups.length, 2);
  assert.deepEqual(groups[0]?.map((r) => r.room), ["R1", "R3"]);
  assert.deepEqual(groups[1]?.map((r) => r.room), ["R2", "R4"]);
  assert.deepEqual(
    clusterByAffinity(nodes, 2).map((g) => g.map((r) => r.room)),
    groups.map((g) => g.map((r) => r.room)),
  );
  assert.deepEqual(clusterByAffinity(nodes.slice(0, 1), 2), []);
});

test("room-graph: l'etichetta di un gruppo cita l'area comune e i termini ricorrenti", () => {
  const group = [
    formatRoomRecord("R1", turn("refresh token oauth", "src/auth/oauth.ts"), 1),
    formatRoomRecord("R2", turn("lockout oauth login", "src/auth/lockout.ts"), 2),
  ];
  const label = roomClusterLabel(group);
  assert.match(label, /src\/auth/);
  assert.doesNotMatch(label, /…/);
  assert.ok(topTerms(group, 4).includes("oauth"));
});

test("room-graph: searchGraph richiama una stanza che il lessico non troverebbe", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-graph-"));
  const mem = RoomMemory.open(dir, "s1", 8);
  mem.append(formatRoomRecord("R1", turn("implementa la verifica TOTP", "src/auth/verifier.ts"), 1));
  mem.append(formatRoomRecord("R2", turn("riduci la finestra di tolleranza a trenta secondi", "src/auth/verifier.ts"), 2));
  mem.append(formatRoomRecord("R3", turn("tema scuro delle card", "src/ui/theme.css"), 3));

  const lexical = mem.search("TOTP", 5).map((h) => h.record.room);
  assert.ok(!lexical.includes("R2"), "il lessico da solo non arriva a R2");

  const graph = mem.searchGraph("TOTP", 5);
  const rooms = graph.map((h) => h.record.room);
  assert.ok(rooms.includes("R1"));
  assert.ok(rooms.includes("R2"), "la traversata deve portare la stanza che tocca lo stesso file");
  assert.ok(!rooms.includes("R3"), "una stanza senza file in comune resta fuori");
  assert.equal(graph[0]?.record.room, "R1");
  assert.equal(graph.find((h) => h.record.room === "R2")?.viaGraph, true);
});

test("room-graph: il grafo sopravvive alla rilettura dello store", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-graph-"));
  const first = RoomMemory.open(dir, "s1", 8);
  first.append(formatRoomRecord("R1", turn("verifica TOTP", "src/auth/totp.ts"), 1));
  first.append(formatRoomRecord("R2", turn("tolleranza a trenta secondi", "src/auth/totp.ts"), 2));

  const reopened = RoomMemory.open(dir, "s1", 8);
  assert.deepEqual([...reopened.graph().roomsTouching("src/auth/totp.ts")], ["R1", "R2"]);
  assert.equal(reopened.neighbors("R1")[0]?.room, "R2");
});
