import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runTurn } from "../src/core/agent.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { builtinTools, recallTool } from "../src/tools/builtin.js";
import { Session } from "../src/core/session.js";
import { buildConfig } from "../src/core/config.js";
import { RoomMemory, formatRoomRecord } from "../src/gobidgroup/room-memory.js";
import type { AgentEvent, ModelTurn, Provider } from "../src/core/types.js";

function fakeProvider(replies: readonly string[]): Provider {
  let i = 0;
  return {
    id: "fake",
    models: [],
    async complete(): Promise<ModelTurn> {
      const text = replies[i] ?? "ok";
      i += 1;
      return { text, toolCalls: [], stopReason: "end" };
    },
  };
}

function setup(replies: readonly string[]) {
  const dir = mkdtempSync(join(tmpdir(), "talos-life-"));
  const config = buildConfig({ cwd: dir, env: { TALOS_NO_GLOBAL_CONFIG: "1" } as NodeJS.ProcessEnv });
  const session = Session.create(config.sessionDir, "sx");
  const tools = new ToolRegistry();
  for (const t of builtinTools) tools.register(t);
  const deps = { provider: fakeProvider(replies), tools, session, config, env: { TALOS_ROOM_COMPACT: "always", TALOS_CTX_LEARN: "off" }, confirm: async () => true };
  return { dir, config, session, deps };
}

test("ciclo stanze: ogni turno archivia una stanza e compatta il contesto", async () => {
  const { config, session, deps } = setup([
    "Ho corretto il calcolo IVA al 22% in fattura.py",
    "Ho aggiunto la giacenza PMP in inventory.py",
  ]);
  const signal = new AbortController().signal;

  const events1: AgentEvent[] = [];
  await runTurn(deps, "Sistema il calcolo IVA in fattura.py", (e) => events1.push(e), signal);
  assert.ok(events1.some((e) => e.type === "compacted"));
  const mem1 = RoomMemory.open(config.sessionDir, "sx");
  assert.equal(mem1.count(), 1);
  const h1 = session.history();
  assert.ok(h1.length <= 2);
  assert.match(h1.map((m) => m.content.map((p) => (p.type === "text" ? p.text : "")).join(" ")).join(" "), /ATTIVITA_ARCHIVIATE/);

  const events2: AgentEvent[] = [];
  await runTurn(deps, "Aggiungi la giacenza di magazzino con PMP", (e) => events2.push(e), signal);
  const mem2 = RoomMemory.open(config.sessionDir, "sx");
  assert.equal(mem2.count(), 2);
});

test("ciclo stanze: il tool recall recupera una stanza archiviata per query", async () => {
  const { dir, config, deps } = setup(["Ho corretto il calcolo IVA al 22% in fattura.py"]);
  const signal = new AbortController().signal;
  await runTurn(deps, "Sistema il calcolo IVA in fattura.py", () => {}, signal);

  const out = await recallTool.handler(
    { query: "calcolo IVA fattura" },
    { cwd: dir, signal, confirm: async () => true, sessionId: "sx", sessionDir: config.sessionDir },
  );
  assert.match(out, /IVA/i);
  assert.match(out, /@goal\[R1\]/);
});

test("ciclo stanze: con fanout basso le stanze rollano in un castello", async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-life-"));
  const config = buildConfig({ cwd: dir, env: { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_ROOM_FANOUT: "2" } as NodeJS.ProcessEnv });
  const session = Session.create(config.sessionDir, "sx");
  const tools = new ToolRegistry();
  for (const t of builtinTools) tools.register(t);
  const deps = { provider: fakeProvider(["a", "b"]), tools, session, config, env: { TALOS_ROOM_COMPACT: "always", TALOS_CTX_LEARN: "off" }, confirm: async () => true };
  const signal = new AbortController().signal;

  await runTurn(deps, "Prima stanza: calcolo IVA", () => {}, signal);
  await runTurn(deps, "Seconda stanza: giacenza magazzino", () => {}, signal);
  await runTurn(deps, "Terza stanza: chiusura di cassa", () => {}, signal);

  const mem = RoomMemory.open(config.sessionDir, "sx", 2);
  assert.equal(mem.count(), 4);
  const front = mem.frontier();
  assert.equal(front.length, 2);
  assert.equal(front[0]?.level, 1);
  assert.equal(front[1]?.level, 0);
  assert.match(session.history().map((m) => m.content.map((p) => (p.type === "text" ? p.text : "")).join(" ")).join(" "), /@gruppo\[C1\]/);
});

test("ciclo stanze: recall espande un castello nelle stanze figlie", async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-life-"));
  const config = buildConfig({ cwd: dir, env: { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_ROOM_FANOUT: "2" } as NodeJS.ProcessEnv });
  const session = Session.create(config.sessionDir, "sx");
  const tools = new ToolRegistry();
  for (const t of builtinTools) tools.register(t);
  const deps = { provider: fakeProvider(["a", "b"]), tools, session, config, env: { TALOS_ROOM_COMPACT: "always", TALOS_CTX_LEARN: "off" }, confirm: async () => true };
  const signal = new AbortController().signal;

  await runTurn(deps, "Prima stanza: calcolo IVA", () => {}, signal);
  await runTurn(deps, "Seconda stanza: giacenza magazzino", () => {}, signal);
  await runTurn(deps, "Terza stanza: chiusura di cassa", () => {}, signal);

  const out = await recallTool.handler(
    { rooms: ["C1"], expand: true },
    { cwd: dir, signal, confirm: async () => true, sessionId: "sx", sessionDir: config.sessionDir },
  );
  assert.match(out, /RIEPILOGO_GRUPPO C1/);
  assert.match(out, /@goal\[R1\]/);
  assert.match(out, /@goal\[R2\]/);
});

test("ciclo stanze: perRoom=false non archivia ne' compatta", async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-life-"));
  const config = buildConfig({ cwd: dir, env: { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_ROOM_MEMORY: "0" } as NodeJS.ProcessEnv });
  const session = Session.create(config.sessionDir, "sx");
  const tools = new ToolRegistry();
  for (const t of builtinTools) tools.register(t);
  const deps = { provider: fakeProvider(["fatto"]), tools, session, config, env: { TALOS_ROOM_COMPACT: "always", TALOS_CTX_LEARN: "off" }, confirm: async () => true };
  const events: AgentEvent[] = [];
  await runTurn(deps, "Fai qualcosa", (e) => events.push(e), new AbortController().signal);

  assert.ok(!events.some((e) => e.type === "compacted"));
  assert.equal(RoomMemory.open(config.sessionDir, "sx").count(), 0);
});

test("ciclo stanze: recall(files) trova chi ha gia' toccato un file", async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-life-"));
  const config = buildConfig({ cwd: dir, env: { TALOS_NO_GLOBAL_CONFIG: "1" } as NodeJS.ProcessEnv });
  const mem = RoomMemory.open(config.sessionDir, "sx");
  mem.append(
    formatRoomRecord(
      "R1",
      [
        { role: "user", content: [{ type: "text", text: "sistema la verifica delle credenziali" }] },
        { role: "assistant", content: [{ type: "tool_call", id: "c1", name: "edit_file", input: { path: "src/auth/verifier.ts" } }] },
        { role: "tool", content: [{ type: "tool_result", callId: "c1", output: "ok", isError: false }] },
        { role: "assistant", content: [{ type: "text", text: "verifica sistemata" }] },
      ],
      1,
    ),
  );

  const signal = new AbortController().signal;
  const out = await recallTool.handler(
    { files: ["src/auth/verifier.ts"] },
    { cwd: dir, signal, confirm: async () => true, sessionId: "sx", sessionDir: config.sessionDir },
  );
  assert.match(out, /@goal\[R1\]/);

  const miss = await recallTool.handler(
    { files: ["src/altro/mai-toccato.ts"] },
    { cwd: dir, signal, confirm: async () => true, sessionId: "sx", sessionDir: config.sessionDir },
  );
  assert.match(miss, /nessuna attivita ha toccato/);
});
