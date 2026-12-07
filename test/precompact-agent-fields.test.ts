import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compactNow } from "../src/core/agent.js";
import { buildConfig } from "../src/core/config.js";
import { Session } from "../src/core/session.js";
import { ToolRegistry } from "../src/tools/registry.js";
import type { HookHost } from "../src/hooks/scoped.js";
import type { CompleteInput, ModelTurn, Provider } from "../src/core/types.js";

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

test("PreCompact e PostCompact includono agent_id/agent_type per i sub agent", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "talos-precompact-agent-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env = { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_CTX_LEARN: "0", TALOS_ROOM_COMPACT: "never" } as NodeJS.ProcessEnv;
  const config = buildConfig({ cwd: dir, env });
  const session = bigSession(config.sessionDir, "worker-alfa");
  const { host, payloads } = captureHost();

  const done = await compactNow(
    {
      provider: summaryProvider(),
      tools: new ToolRegistry(),
      session,
      confirm: async () => true,
      config: {
        ...config,
        system: "Base",
        contextWindow: 8_000,
        compaction: { ...config.compaction, keepRecentTokens: 1, perRoom: false },
        roomNamespace: "worker-alfa",
        contextSources: {
          memoryFiles: [],
          agents: [{ agentType: "Esploratore", source: "runtime", text: "Sei un esploratore." }],
        },
      },
      host,
    },
    new AbortController().signal,
    () => {},
  );

  assert.ok(done, "la compattazione deve riuscire");
  const pre = payloads.find((p) => p.event === "PreCompact");
  const post = payloads.find((p) => p.event === "PostCompact");
  assert.ok(pre, "PreCompact deve essere emesso");
  assert.ok(post, "PostCompact deve essere emesso");
  assert.equal(pre.data["agent_id"], "worker-alfa", "PreCompact.agent_id = slug del sub agent");
  assert.equal(pre.data["agent_type"], "Esploratore", "PreCompact.agent_type = tipo del sub agent");
  assert.equal(post.data["agent_id"], "worker-alfa", "PostCompact.agent_id = slug del sub agent");
  assert.equal(post.data["agent_type"], "Esploratore", "PostCompact.agent_type = tipo del sub agent");
});

test("PreCompact e PostCompact non includono agent_id/agent_type per la sessione principale", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "talos-precompact-main-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env = { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_CTX_LEARN: "0", TALOS_ROOM_COMPACT: "never" } as NodeJS.ProcessEnv;
  const config = buildConfig({ cwd: dir, env });
  const session = bigSession(config.sessionDir, "main");
  const { host, payloads } = captureHost();

  const done = await compactNow(
    {
      provider: summaryProvider(),
      tools: new ToolRegistry(),
      session,
      confirm: async () => true,
      config: {
        ...config,
        system: "Base",
        contextWindow: 8_000,
        compaction: { ...config.compaction, keepRecentTokens: 1, perRoom: false },
      },
      host,
    },
    new AbortController().signal,
    () => {},
  );

  assert.ok(done, "la compattazione deve riuscire");
  const pre = payloads.find((p) => p.event === "PreCompact");
  const post = payloads.find((p) => p.event === "PostCompact");
  assert.ok(pre, "PreCompact deve essere emesso");
  assert.ok(post, "PostCompact deve essere emesso");
  assert.equal(pre.data["agent_id"], undefined, "sessione principale: nessun agent_id in PreCompact");
  assert.equal(pre.data["agent_type"], undefined, "sessione principale: nessun agent_type in PreCompact");
  assert.equal(post.data["agent_id"], undefined, "sessione principale: nessun agent_id in PostCompact");
  assert.equal(post.data["agent_type"], undefined, "sessione principale: nessun agent_type in PostCompact");
});

test("PreCompact e PostCompact includono agent_id ma agent_type undefined se contextSources vuoto", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "talos-precompact-notype-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env = { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_CTX_LEARN: "0", TALOS_ROOM_COMPACT: "never" } as NodeJS.ProcessEnv;
  const config = buildConfig({ cwd: dir, env });
  const session = bigSession(config.sessionDir, "worker-notype");
  const { host, payloads } = captureHost();

  const done = await compactNow(
    {
      provider: summaryProvider(),
      tools: new ToolRegistry(),
      session,
      confirm: async () => true,
      config: {
        ...config,
        system: "Base",
        contextWindow: 8_000,
        compaction: { ...config.compaction, keepRecentTokens: 1, perRoom: false },
        roomNamespace: "worker-notype",
      },
      host,
    },
    new AbortController().signal,
    () => {},
  );

  assert.ok(done, "la compattazione deve riuscire");
  const pre = payloads.find((p) => p.event === "PreCompact");
  const post = payloads.find((p) => p.event === "PostCompact");
  assert.ok(pre, "PreCompact deve essere emesso");
  assert.ok(post, "PostCompact deve essere emesso");
  assert.equal(pre.data["agent_id"], "worker-notype");
  assert.equal(pre.data["agent_type"], undefined, "nessun agentType se contextSources è vuoto");
  assert.ok(!Object.hasOwn(pre.data, "agent_type"), "agent_type non deve essere presente come chiave quando il tipo è assente");
  assert.equal(post.data["agent_id"], "worker-notype");
  assert.equal(post.data["agent_type"], undefined);
  assert.ok(!Object.hasOwn(post.data, "agent_type"), "agent_type non deve essere chiave esplicita nel PostCompact quando assente");
});
