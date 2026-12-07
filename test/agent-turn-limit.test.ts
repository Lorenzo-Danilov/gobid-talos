import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runTurn } from "../src/core/agent.js";
import { buildConfig } from "../src/core/config.js";
import { Session } from "../src/core/session.js";
import { ToolRegistry } from "../src/tools/registry.js";
import type { AgentEvent, Provider } from "../src/core/types.js";

function fixture(t: TestContext, toolTurns: number, options: { legacyLimit?: string; abortAt?: number } = {}) {
  const cwd = mkdtempSync(join(tmpdir(), "talos-turn-limit-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const env = { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_COMPACTION: "0", TALOS_CTX_LEARN: "0",
    TALOS_HOST_PROFILE: "chat", TALOS_CTX_MARKET: "0", TALOS_AUTO_TITLE: "0",
    ...(options.legacyLimit ? { TALOS_MAX_TURNS: options.legacyLimit } : {}) };
  const config = { ...buildConfig({ cwd, env }), model: "turn-limit/model", contextWindow: 1_000_000 };
  const session = Session.create(config.sessionDir, "turn-limit");
  const controller = new AbortController();
  const events: AgentEvent[] = [];
  let calls = 0, executed = 0;
  const tools = new ToolRegistry();
  tools.register({ name: "progress_probe", description: "Record fixture progress", schema: { type: "object", properties: {} },
    handler: async () => {
      executed++;
      if (executed === options.abortAt) controller.abort();
      return `step ${executed}`;
    } });
  const provider: Provider = { id: "turn-limit", models: ["model"], async complete() {
    calls++;
    return calls <= toolTurns
      ? { text: "", toolCalls: [{ type: "tool_call", id: `step-${calls}`, name: "progress_probe", input: {} }], stopReason: "tool_use" }
      : { text: "Completato.", toolCalls: [], stopReason: "end" };
  } };
  return { events, session, calls: () => calls, executed: () => executed,
    run: () => runTurn({ config, env, session, tools, provider, confirm: async () => true },
      "Esegui i passi della prova.", event => events.push(event), controller.signal) };
}

test("the shared agent loop completes beyond the former default of 200 turns", async t => {
  const h = fixture(t, 205);
  await h.run();
  assert.equal(h.calls(), 206);
  assert.equal(h.executed(), 205);
  assert.equal(h.events.filter(event => event.type === "done").length, 1);
  assert.deepEqual(h.events.filter(event => event.type === "error"), []);
  const started = h.events.filter(event => event.type === "turn_start");
  assert.equal(started.length, 206);
  assert.equal(started.at(-1)?.turn, 205, "turn events keep their zero-based numbering");
});

test("legacy TALOS_MAX_TURNS no longer stops a run", async t => {
  const h = fixture(t, 3, { legacyLimit: "1" });
  await h.run();
  assert.equal(h.calls(), 4);
  assert.equal(h.executed(), 3);
  assert.equal(h.events.filter(event => event.type === "done").length, 1);
  assert.deepEqual(h.events.filter(event => event.type === "error"), []);
});

test("manual stop still interrupts the shared loop after more than 200 turns", async t => {
  const h = fixture(t, 210, { abortAt: 205 });
  await h.run();
  assert.equal(h.calls(), 205);
  assert.equal(h.executed(), 205);
  assert.equal(h.events.some(event => event.type === "done"), false);
  assert.ok(h.events.some(event => event.type === "error" && event.message === "interrotto"));
});
