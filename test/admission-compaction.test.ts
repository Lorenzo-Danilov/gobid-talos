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
import { RequestBudget } from "../src/core/request-plan.js";

function fixture(t: TestContext, compaction = "1") {
  const cwd = mkdtempSync(join(tmpdir(), "talos-admission-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const env = { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_COMPACTION: compaction, TALOS_KEEP_RECENT_TOKENS: "500",
    TALOS_ROOM_MEMORY: "0", TALOS_CTX_LEARN: "0", TALOS_HOST_PROFILE: "chat", TALOS_CTX_MARKET: "0", TALOS_AUTO_TITLE: "0" };
  const config = { ...buildConfig({ cwd, env }), model: "admission/model", contextWindow: 60_000, maxTokens: 2_000 };
  const session = Session.create(config.sessionDir, "admission");
  for (let i = 0; i < 6; i++) {
    session.append({ role: "user", content: [{ type: "text", text: `richiesta ${i} ` + "x".repeat(10_000) }] });
    session.append({ role: "assistant", content: [{ type: "text", text: `risposta ${i} ` + "y".repeat(10_000) }] });
  }
  const events: AgentEvent[] = [];
  let agentCalls = 0, summaries = 0;
  const tools = new ToolRegistry();
  tools.register({ name: "probe", description: "Fixture", schema: { type: "object", properties: {} }, handler: async () => "ok" });
  const provider: Provider = { id: "admission", models: ["model"], async complete(request) {
    if (request.system.includes("compressore di contesto")) {
      summaries++;
      return { text: "@task[attivo]: prova di ammissione", toolCalls: [], stopReason: "end" };
    }
    agentCalls++;
    return agentCalls === 1
      ? { text: "", toolCalls: [{ type: "tool_call", id: "probe-1", name: "probe", input: {} }], stopReason: "tool_use",
          usage: { inputTokens: 10_000_000, outputTokens: 1 } }
      : { text: "Completato.", toolCalls: [], stopReason: "end" };
  } };
  return { events, summaries: () => summaries, agentCalls: () => agentCalls,
    run: () => runTurn({ config, env, session, tools, provider, confirm: async () => true },
      "Continua.", event => events.push(event), new AbortController().signal) };
}

test("calibrated context triggers compaction instead of failing admission", async t => {
  const h = fixture(t);
  await h.run();
  assert.deepEqual(h.events.filter(event => event.type === "error"), []);
  assert.ok(h.summaries() >= 1, "la cronologia viene compattata");
  assert.equal(h.agentCalls(), 2);
  assert.equal(h.events.filter(event => event.type === "done").length, 1);
});

test("without compaction a request inflated only by calibration still reaches the provider", async t => {
  const h = fixture(t, "0");
  await h.run();
  assert.deepEqual(h.events.filter(event => event.type === "error"), []);
  assert.equal(h.summaries(), 0);
  assert.equal(h.agentCalls(), 2);
});

test("calibration ignores small requests and comes back down", () => {
  const budget = new RequestBudget();
  budget.observe({ inputTokens: 10_000, outputTokens: 1 }, 3_000);
  assert.equal(budget.calibration, 1);
  budget.observe({ inputTokens: 100_000, outputTokens: 1 }, 40_000);
  assert.equal(budget.calibration, 2.5);
  budget.observe({ inputTokens: 120_000, outputTokens: 1 }, 80_000);
  assert.equal(budget.calibration, 2);
  budget.reset();
  assert.equal(budget.calibration, 1);
});
