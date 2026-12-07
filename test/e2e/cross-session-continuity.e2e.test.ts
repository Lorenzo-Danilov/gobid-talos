import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildMemoryPacket } from "../../src/gobidgroup/memory-packet.js";
import { GobidGroupPlanStore } from "../../src/gobidgroup/plan-store.js";
import { RoomMemory, formatRoomRecord } from "../../src/gobidgroup/room-memory.js";
import { createVision, GobidGroupVisionStore } from "../../src/gobidgroup/vision.js";
import { MemoryStore } from "../../src/gobidgroup/memory-store.js";
import type { Message } from "../../src/core/types.js";
import { recallTool } from "../../src/tools/builtin.js";
import { AssetStore } from "../../src/backend/assets.js";
import { RoomMemoryAssetSink } from "../../src/backend/asset-events.js";


function devTurn(goal: string, toolName: string, arg: string, result: string, output: string): readonly Message[] {
  return [
    { role: "user", content: [{ type: "text", text: goal }] },
    {
      role: "assistant",
      content: [
        { type: "tool_use", id: "t1", name: toolName, input: { path: arg } } as unknown as Message["content"][number],
        { type: "text", text: output },
      ],
    },
    {
      role: "user",
      content: [{ type: "tool_result", toolUseId: "t1", content: result } as unknown as Message["content"][number]],
    },
  ] as readonly Message[];
}

test("E2E continuita': nuova sessione ricostruisce il working set tecnico via MemoryPacket", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-e2e-cont-"));
  const oldSession = "dev-session-1";

  const plan = GobidGroupPlanStore.open(dir, oldSession);
  plan.setCastle("auth-refactor", "Refactor modulo auth", [
    "Estrarre OAuth in package dedicato",
    "Migrare schema tabella sessions",
    "Correggere bug scadenza token",
  ]);
  plan.mark("auth-refactor", "T01", "completed");
  plan.addNote("auth-refactor", "T01", "decisione: OAuth estratto in packages/auth-oauth con barrel index.ts");
  plan.mark("auth-refactor", "T02", "running");
  plan.addNote("auth-refactor", "T02", "root cause migrazione: la colonna sessions.expires_at era TEXT, va a TIMESTAMP");
  plan.addNote("auth-refactor", "T03", "bug token: refreshToken non azzerava expiresAt -> sessioni zombie");

  GobidGroupVisionStore.open(dir, oldSession).set(createVision({
    taskId: "auth-refactor",
    goal: "Modulo auth refactored: OAuth isolato, schema migrato, token corretti",
    value: "Auth manutenibile e senza sessioni zombie",
    features: [
      { title: "Package auth-oauth", priority: "core" },
      { title: "Migrazione sessions", priority: "core" },
    ],
  }));

  const rooms = RoomMemory.open(dir, oldSession);
  rooms.append(formatRoomRecord(
    "R1",
    devTurn(
      "estrai OAuth in packages/auth-oauth",
      "edit_file",
      "src/auth/oauth.ts",
      "moved 4 functions to packages/auth-oauth/index.ts",
      "OAuth estratto: spostate authorize, callback, refresh in packages/auth-oauth.",
    ),
    Date.now() - 3000,
  ));
  rooms.append(formatRoomRecord(
    "R2",
    devTurn(
      "migra schema tabella sessions expires_at a TIMESTAMP",
      "write_file",
      "migrations/003_sessions_expires.sql",
      "migration created, ALTER TABLE sessions ALTER COLUMN expires_at TYPE TIMESTAMP",
      "Migrazione 003 creata per convertire expires_at a TIMESTAMP.",
    ),
    Date.now() - 2000,
  ));
  rooms.append(formatRoomRecord(
    "R3",
    devTurn(
      "fix bug scadenza token refreshToken",
      "edit_file",
      "packages/auth-oauth/token.ts",
      "refreshToken now resets expiresAt",
      "Bug risolto: refreshToken ora azzera e ricalcola expiresAt.",
    ),
    Date.now() - 1000,
  ));

  const newSession = "dev-session-2";
  assert.equal(RoomMemory.open(dir, newSession).frontier().length, 0);
  assert.equal(GobidGroupPlanStore.open(dir, newSession).castles().length, 0);

  const packet = buildMemoryPacket({ sessionDir: dir, scopeId: newSession });
  assert.ok(packet, "il memory packet non deve essere vuoto in una nuova sessione di progetto");
  assert.match(packet, /working_set_progetto/);
  assert.match(packet, /WORKING_SET_PROGETTO/);

  assert.match(packet, /auth-refactor/);
  assert.match(packet, /Refactor modulo auth/);
  assert.match(packet, /Modulo auth refactored/);
  assert.match(packet, /dev-session-1/);
});

test("E2E continuita': recall in nuova sessione recupera root cause del debug precedente", async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-e2e-cont2-"));
  const signal = new AbortController().signal;

  const plan = GobidGroupPlanStore.open(dir, "debug-session");
  plan.setCastle("perf", "Debug lentezza query", ["Profilare query lista ordini"]);
  plan.addNote("perf", "T01", "root cause: manca indice su orders.customer_id, full scan su 2M righe");

  const out = await recallTool.handler(
    { query: "indice orders customer_id full scan", domains: ["notes"], mode: "evidence" },
    { cwd: dir, signal, confirm: async () => true, sessionId: "fresh-session", sessionDir: dir },
  );
  assert.match(out, /debug-session/);
  assert.match(out, /manca indice su orders\.customer_id/);
});

test("E2E continuita': eventi cross-domain del refactor sono interrogabili (plan+notes)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-e2e-cont3-"));
  const signal = new AbortController().signal;

  const plan = GobidGroupPlanStore.open(dir, "migration-session");
  plan.setCastle("db-migrate", "Migrazione Postgres", ["Convertire JSON in JSONB", "Backfill dati"]);
  plan.mark("db-migrate", "T01", "completed");
  plan.addNote("db-migrate", "T01", "scelta: JSONB con indice GIN per query su payload");

  const events = MemoryStore.open(dir, "migration-session").all();
  const types = events.map((e) => e.type);
  assert.ok(types.includes("plan.castle.set"));
  assert.ok(types.includes("plan.task.marked"));
  assert.ok(types.includes("note.added"));

  const out = await recallTool.handler(
    { query: "JSONB indice GIN payload", domains: ["notes", "plan"], mode: "evidence" },
    { cwd: dir, signal, confirm: async () => true, sessionId: "another-session", sessionDir: dir },
  );
  assert.match(out, /JSONB con indice GIN/);
});

test("E2E continuita': asset analizzato in una sessione e' richiamabile nella successiva", async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-e2e-cont4-"));
  const signal = new AbortController().signal;
  const storeId = "asset-session";

  const sink = RoomMemoryAssetSink.open(dir, storeId);
  const store = AssetStore.open(dir, sink);
  const a = store.create("vision-1", "u1", {
    kind: "file",
    name: "spec-migrazione-postgres.md",
    data: Buffer.from("# Migrazione Postgres\nConvertire payload JSON in JSONB"),
  }, "db-migrate/T01");
  store.recordAnalysis(a.id, "u1", "La spec richiede backfill incrementale per evitare lock prolungati su orders", "db-migrate/T01");

  const rooms = RoomMemory.open(dir, storeId).frontier();
  assert.ok(rooms.some((r) => /spec-migrazione-postgres/.test(r.title)));

  const out = await recallTool.handler(
    { query: "backfill incrementale lock orders migrazione", mode: "evidence" },
    { cwd: dir, signal, confirm: async () => true, sessionId: "post-asset-session", sessionDir: dir, roomStoreId: storeId },
  );
  assert.match(out, /backfill incrementale/);
});
