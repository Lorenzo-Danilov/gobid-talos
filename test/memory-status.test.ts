import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RoomMemory, formatRoomRecord } from "../src/gobidgroup/room-memory.js";
import { memoryStatus } from "../src/gobidgroup/memory-status.js";
import type { Message } from "../src/core/types.js";

function turn(prompt: string, file: string): Message[] {
  return [
    { role: "user", content: [{ type: "text", text: prompt }] },
    { role: "assistant", content: [{ type: "tool_call", id: "c1", name: "edit_file", input: { path: file } }] },
    { role: "tool", content: [{ type: "tool_result", callId: "c1", output: "ok", isError: false }] },
    { role: "assistant", content: [{ type: "text", text: `fatto: ${prompt}` }] },
  ];
}

test("memory-status: senza memoria archiviata non c'e' niente da mostrare", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-mstatus-"));
  assert.equal(memoryStatus(dir, "vuota"), null);
});

test("memory-status: frontiera, costo dell'indice e densita' del grafo", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-mstatus-"));
  const mem = RoomMemory.open(dir, "s1", 2);
  mem.append(formatRoomRecord("R1", turn("rotazione refresh token", "src/auth/oauth.ts"), 1));
  mem.append(formatRoomRecord("R2", turn("lockout progressivo", "src/auth/oauth.ts"), 2));
  mem.append(formatRoomRecord("R3", turn("tema scuro delle card", "src/ui/theme.css"), 3));
  mem.rollup(4);

  const status = memoryStatus(dir, "s1", { fanout: 2 });
  assert.ok(status);
  assert.equal(status?.rooms, 3);
  assert.equal(status?.frontier.length, 2);
  const castle = status?.frontier[0];
  assert.equal(castle?.level, 1);
  assert.equal(castle?.rooms, 2, "il castello dichiara quante stanze contiene");
  assert.equal(castle?.recent, false);
  const room = status?.frontier[1];
  assert.equal(room?.level, 0);
  assert.equal(room?.rooms, 1);
  assert.equal(room?.recent, true, "l'ultima voce e' il turno piu' recente");
  assert.ok((status?.indexTokens ?? 0) > 0);
  assert.deepEqual(status?.graph, { files: 2, edges: 3 });
});

test("memory-status: mostra solo la coda della frontiera", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-mstatus-"));
  const mem = RoomMemory.open(dir, "s1", 8);
  for (let i = 1; i <= 5; i += 1) mem.append(formatRoomRecord(`R${i}`, turn(`task ${i}`, `src/mod${i}.ts`), i));

  const status = memoryStatus(dir, "s1", { limit: 2 });
  assert.deepEqual(status?.frontier.map((n) => n.id), ["R4", "R5"]);
  assert.equal(status?.frontier[1]?.recent, true);
  assert.equal(status?.rooms, 5, "il conteggio resta quello totale");
});
