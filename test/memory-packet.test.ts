import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runTurn } from "../src/core/agent.js";
import { buildConfig } from "../src/core/config.js";
import { Session } from "../src/core/session.js";
import type { CompletionRequest, ModelTurn, Provider, Tool } from "../src/core/types.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { buildMemoryPacket } from "../src/gobidgroup/memory-packet.js";
import { GobidGroupPlanStore } from "../src/gobidgroup/plan-store.js";
import { RoomMemory } from "../src/gobidgroup/room-memory.js";
import { createVision, GobidGroupVisionStore } from "../src/gobidgroup/vision.js";

test("memory-packet: combina piano, vision ed eventi recenti", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-packet-"));
  const plan = GobidGroupPlanStore.open(dir, "s1");
  plan.setCastle("auth", "Autenticazione", ["Login OAuth"]);
  plan.addNote("auth", "T01", "decisione: usare PKCE");
  GobidGroupVisionStore.open(dir, "s1").set(createVision({
    taskId: "T42",
    goal: "Memory OS operativo",
    value: "Contesto unificato per Talos",
  }));

  const packet = buildMemoryPacket({ sessionDir: dir, scopeId: "s1" });

  assert.match(packet, /TALOS_MEMORY_PACKET/);
  assert.match(packet, /@plan\[auth\]/);
  assert.match(packet, /@vision\[T42\]/);
  assert.match(packet, /note\.added/);
});

test("memory-packet: la frontiera privilegia le stanze recenti", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-packet-recent-"));
  const rooms = RoomMemory.open(dir, "s1", 100);
  for (let index = 1; index <= 14; index += 1) {
    rooms.append({
      room: `R${index}`, level: 0, title: `stanza ${index}`, terms: [`term${index}`],
      body: `body ${index}`, children: [], parent: null, createdAt: index,
    });
  }
  const packet = buildMemoryPacket({ sessionDir: dir, scopeId: "s1" });
  assert.match(packet, /@frontiera\[R14\]/);
  assert.doesNotMatch(packet, /@frontiera\[R2\]/);
});

test("agent: inietta Memory Packet nel canale operativo del provider", async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-packet-"));
  const config = buildConfig({ cwd: dir, env: { TALOS_NO_GLOBAL_CONFIG: "1" } as NodeJS.ProcessEnv });
  const session = Session.create(config.sessionDir, "sx");
  GobidGroupPlanStore.open(config.sessionDir, "sx").setCastle("auth", "Autenticazione", ["Login OAuth"]);

  let seenSystem = "";
  const provider: Provider = {
    id: "fake",
    models: [],
    async complete(req: CompletionRequest): Promise<ModelTurn> {
      if (req.system.startsWith("You are reviewing whether")) return { text: JSON.stringify({ decision: "stop", reason: "Verifica del contesto conclusa" }), toolCalls: [], stopReason: "end" };
      seenSystem = req.turnContext ?? "";
      return { text: "ok", toolCalls: [], stopReason: "end" };
    },
  };

  await runTurn(
    { provider, tools: new ToolRegistry(), session, config, confirm: async () => true,
      env: { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_CONTEXT_PACK_INLINE: "1" } },
    "continua",
    () => {},
    new AbortController().signal,
  );

  assert.match(seenSystem, /TALOS_MEMORY_PACKET/);
  assert.match(seenSystem, /@plan\[auth\]/);
});

test("agent: di default al posto del Memory Packet viaggia solo il rimando a recall", async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-packet-"));
  const config = buildConfig({ cwd: dir, env: { TALOS_NO_GLOBAL_CONFIG: "1" } as NodeJS.ProcessEnv });
  const session = Session.create(config.sessionDir, "sx");
  GobidGroupPlanStore.open(config.sessionDir, "sx").setCastle("auth", "Autenticazione", ["Login OAuth"]);
  let seen = "";
  const provider: Provider = {
    id: "fake",
    models: [],
    async complete(req: CompletionRequest): Promise<ModelTurn> {
      if (req.system.startsWith("You are reviewing whether")) return { text: JSON.stringify({ decision: "stop", reason: "Verifica del contesto conclusa" }), toolCalls: [], stopReason: "end" };
      seen = req.turnContext ?? "";
      return { text: "ok", toolCalls: [], stopReason: "end" };
    },
  };
  await runTurn({ provider, tools: new ToolRegistry(), session, config, confirm: async () => true, env: { TALOS_NO_GLOBAL_CONFIG: "1" } },
    "continua", () => {}, new AbortController().signal);
  assert.doesNotMatch(seen, /TALOS_MEMORY_PACKET|@plan\[auth\]/);
  assert.match(seen, /\[MEMORIA\][^]*recall/);
});

test("memory-packet: nuova sessione eredita working set recente da altre sessioni", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-packet-"));
  const old = GobidGroupPlanStore.open(dir, "old-session");
  old.setCastle("crm", "Restyling grafico gobidgroup-crm frontend", ["localizzare /workspace", "migliorare header"]);
  old.addNote("crm", "T01", "scoperta: /workspace appartiene al CRM, non altrove");

  const packet = buildMemoryPacket({ sessionDir: dir, scopeId: "new-session" });

  assert.match(packet, /WORKING_SET_PROGETTO/);
  assert.match(packet, /old-session/);
  assert.match(packet, /workspace appartiene al CRM/);
});

test("agent: archivia stanza parziale quando il giro viene interrotto", async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-packet-"));
  const config = buildConfig({ cwd: dir, env: { TALOS_NO_GLOBAL_CONFIG: "1" } as NodeJS.ProcessEnv });
  const session = Session.create(config.sessionDir, "sx");
  const controller = new AbortController();
  const tools = new ToolRegistry();
  const stopTool: Tool = {
    name: "stop_now",
    description: "test abort",
    schema: { type: "object", properties: {} },
    async handler() {
      controller.abort();
      return "scoperta: workspace e' nel CRM";
    },
  };
  tools.register(stopTool);
  let calls = 0;
  const provider: Provider = {
    id: "fake",
    models: [],
    async complete(): Promise<ModelTurn> {
      calls += 1;
      return {
        text: "",
        toolCalls: [{ type: "tool_call", id: "c1", name: "stop_now", input: {} }],
        stopReason: "tool_use",
      };
    },
  };

  await runTurn(
    { provider, tools, session, config, confirm: async () => true },
    "localizza workspace CRM",
    () => {},
    controller.signal,
  );

  assert.equal(calls, 1);
  const mem = RoomMemory.open(config.sessionDir, "sx");
  assert.equal(mem.count(), 1);
  assert.match(mem.all()[0]?.body ?? "", /workspace e' nel CRM/);
});
