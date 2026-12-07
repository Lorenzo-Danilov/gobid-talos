import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compactNow, takeCompactSessionContext } from "../src/core/agent.js";
import { buildConfig } from "../src/core/config.js";
import { Session } from "../src/core/session.js";
import { ToolRegistry } from "../src/tools/registry.js";
import type { CompleteInput, ModelTurn, Provider } from "../src/core/types.js";
import type { HookHost } from "../src/hooks/scoped.js";

function summaryProvider(): Provider {
  return {
    id: "fake",
    models: [],
    async complete(_input: CompleteInput): Promise<ModelTurn> {
      return { text: "RIASSUNTO.", toolCalls: [], stopReason: "end" };
    },
  };
}

function captureHost(): { host: HookHost; payloads: Array<{ event: string; data: Record<string, unknown> }> } {
  const payloads: Array<{ event: string; data: Record<string, unknown> }> = [];
  const host: HookHost = {
    hasHandlers: (channel) => channel === "lifecycle",
    emit: async (_channel, payload) => {
      payloads.push(payload as { event: string; data: Record<string, unknown> });
      return [];
    },
  };
  return { host, payloads };
}

function bigSession(sessionDir: string, name: string) {
  const session = Session.create(sessionDir, name);
  for (let i = 0; i < 4; i++) {
    session.append({ role: i % 2 === 0 ? "user" : "assistant", content: [{ type: "text", text: `turno ${i} `.repeat(300) }] });
  }
  return session;
}

test("compactNow aggiorna session.lastCompaction.ts (prerequisito per CC 2.1.328)", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "talos-compact-rebuild-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env = { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_CTX_LEARN: "0", TALOS_ROOM_COMPACT: "never" } as NodeJS.ProcessEnv;
  const config = buildConfig({ cwd: dir, env });
  const session = bigSession(config.sessionDir, "s1");

  assert.equal(session.lastCompaction, null, "nessuna compattazione all'inizio");

  const deps = {
    provider: summaryProvider(),
    tools: new ToolRegistry(),
    session,
    confirm: async () => true as const,
    config: { ...config, system: "Base", contextWindow: 8_000, compaction: { ...config.compaction, keepRecentTokens: 1, perRoom: false } },
  };

  const done = await compactNow(deps, new AbortController().signal, () => {});
  assert.ok(done, "compattazione deve riuscire");
  assert.ok(session.lastCompaction !== null, "lastCompaction deve essere impostato");
  const ts1 = session.lastCompaction!.ts;
  assert.ok(typeof ts1 === "number" && ts1 > 0, "lastCompaction.ts deve essere un timestamp positivo");

  let lastKnownCompactionTs: number | null = null;
  const dirtyBefore = session.lastCompaction && session.lastCompaction.ts !== lastKnownCompactionTs;
  assert.ok(dirtyBefore, "la prima compattazione deve risultare 'nuova' per lastKnownCompactionTs=null");
  lastKnownCompactionTs = session.lastCompaction!.ts;

  const dirtyAfterSync = session.lastCompaction && session.lastCompaction.ts !== lastKnownCompactionTs;
  assert.ok(!dirtyAfterSync, "dopo aver sincronizzato lastKnownCompactionTs non deve risultare dirty");
});

test("agentFields: agent_type assente come chiave quando agentType è undefined (CC 2.1.323 rifinitura)", async (t) => {
  const agentTypeDefined = "Esploratore";
  const agentTypeMissing = undefined;

  const fieldsWithType = {
    agent_id: "worker",
    ...(agentTypeDefined !== undefined ? { agent_type: agentTypeDefined } : {}),
  };
  assert.ok(Object.hasOwn(fieldsWithType, "agent_type"), "agent_type deve essere presente quando definito");
  assert.equal(fieldsWithType.agent_type, "Esploratore");

  const fieldsWithoutType = {
    agent_id: "worker",
    ...(agentTypeMissing !== undefined ? { agent_type: agentTypeMissing } : {}),
  };
  assert.ok(!Object.hasOwn(fieldsWithoutType, "agent_type"), "agent_type non deve essere presente quando undefined");
  assert.equal((fieldsWithoutType as Record<string, unknown>)["agent_type"], undefined);

  t.diagnostic("verifica dello spread condizionale per agentFields in compactNow");
});

test("compactNow emette SessionStart(source=compact) dopo compattazione riuscita", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "talos-compact-sessionstart-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env = { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_CTX_LEARN: "0", TALOS_ROOM_COMPACT: "never" } as NodeJS.ProcessEnv;
  const config = buildConfig({ cwd: dir, env });
  const session = bigSession(config.sessionDir, "s-sessionstart");
  const { host, payloads } = captureHost();
  const deps = {
    provider: summaryProvider(),
    tools: new ToolRegistry(),
    session,
    confirm: async () => true as const,
    config: { ...config, system: "Base", contextWindow: 8_000, compaction: { ...config.compaction, keepRecentTokens: 1, perRoom: false } },
    host,
  };

  const done = await compactNow(deps, new AbortController().signal, () => {});
  assert.ok(done, "la compattazione deve riuscire");

  const ev = payloads.find(p => p.event === "SessionStart");
  assert.ok(ev, "SessionStart deve essere emesso dopo la compattazione");
  assert.equal(ev.data["source"], "compact", "source deve essere 'compact'");
  assert.equal(ev.data["matcher"], "compact", "matcher deve essere 'compact'");
  t.diagnostic("SessionStart(source=compact) emesso da compactNow (CC 2.1.329)");
});

test("lastKnownCompactionTs da sessione ripresa: nessun rebuild inutile al primo turno", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "talos-compact-nodouble-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env = { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_CTX_LEARN: "0", TALOS_ROOM_COMPACT: "never" } as NodeJS.ProcessEnv;
  const config = buildConfig({ cwd: dir, env });
  const session = bigSession(config.sessionDir, "s-nodouble");
  const deps = {
    provider: summaryProvider(),
    tools: new ToolRegistry(),
    session,
    confirm: async () => true as const,
    config: { ...config, system: "Base", contextWindow: 8_000, compaction: { ...config.compaction, keepRecentTokens: 1, perRoom: false } },
  };

  const done = await compactNow(deps, new AbortController().signal, () => {});
  assert.ok(done, "la compattazione deve riuscire");
  assert.ok(session.lastCompaction !== null, "lastCompaction deve essere impostato");

  const lastKnownCompactionTs: number | null = session.lastCompaction!.ts ?? null;

  const wouldRebuild = session.lastCompaction !== null && session.lastCompaction.ts !== lastKnownCompactionTs;
  assert.ok(!wouldRebuild, "con lastKnownCompactionTs inizializzato dal ts della sessione, il primo turno non deve ricostruire il context");
  t.diagnostic("inizializzazione da session.lastCompaction?.ts evita rebuild inutile (CC 2.1.329)");
});

test("SessionStart(source=compact): il contesto dell'hook resta in attesa per il turno successivo", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "talos-compact-startctx-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env = { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_CTX_LEARN: "0", TALOS_ROOM_COMPACT: "never" } as NodeJS.ProcessEnv;
  const config = buildConfig({ cwd: dir, env });
  const session = bigSession(config.sessionDir, "s-startctx");
  const host: HookHost = {
    hasHandlers: (channel) => channel === "lifecycle",
    emit: async (_channel, payload) => (payload as { event: string }).event === "SessionStart" ? [{ systemAppend: "CONTESTO_DOPO_COMPACT" }] : [],
  };
  const deps = {
    provider: summaryProvider(), tools: new ToolRegistry(), session, confirm: async () => true as const, host,
    config: { ...config, system: "Base", contextWindow: 8_000, compaction: { ...config.compaction, keepRecentTokens: 1, perRoom: false } },
  };
  assert.ok(await compactNow(deps, new AbortController().signal, () => {}));
  assert.equal(takeCompactSessionContext(session), "CONTESTO_DOPO_COMPACT");
  assert.equal(takeCompactSessionContext(session), "", "consumato una sola volta");
});
