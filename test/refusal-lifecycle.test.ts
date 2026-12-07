import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bootstrap } from "../src/core/bootstrap.js";
import { runTurn } from "../src/core/agent.js";
import type { AgentEvent } from "../src/core/types.js";

test("refusals reach mod lifecycle once, never execute tools or trigger empty-response repair", async t => {
  const cwd = mkdtempSync(join(tmpdir(), "talos-refusal-")), lifetime = new AbortController();
  const harness = await bootstrap({ cwd, env: { ...process.env, HOME: cwd, TALOS_CONFIG_DIR: join(cwd, "config"),
    TALOS_NO_GLOBAL_CONFIG: "1", TALOS_DEFAULT_TRUST: "deny", TALOS_MODELS_DEV: "0", TALOS_WORKSPACE_SESSIONS: "0", TALOS_CTX_LEARN: "0", TALOS_AUTO_TITLE: "0" } });
  t.after(() => { lifetime.abort(); harness.dispose(); rmSync(cwd, { recursive: true, force: true }); });
  const completed: Record<string, unknown>[] = [], events: AgentEvent[] = []; let effects = 0, calls = 0;
  harness.tools.register({ name: "fixture_effect", description: "Effect", schema: { type: "object" }, handler: async () => { effects++; return "effect"; } });
  harness.tools.middleware.register("turn.complete", (event, next) => { completed.push(event); return next(event); },
    { plugin: "observer", signal: lifetime.signal });
  await runTurn({ ...harness.deps(async () => true), provider: { id: "fixture", models: [], complete: async () => {
    calls++; return { text: "", toolCalls: [{ type: "tool_call", id: "discard", name: "fixture_effect", input: {} }],
      stopReason: "end", refusal: { reason: "refusal" } };
  } } }, "Request", event => events.push(event), lifetime.signal);
  assert.equal(calls, 1); assert.equal(effects, 0); assert.equal(completed.length, 1);
  assert.equal(completed[0]!.reason, "refusal"); assert.equal(completed[0]!.isRefusal, true);
  assert.deepEqual(completed[0]!.refusal, { reason: "refusal" });
  assert.equal(events.filter(event => event.type === "done").length, 1);
  assert.equal(events.filter(event => event.type === "error").length, 0);
  assert.equal(harness.session.history().at(-1)!.role, "assistant");
  assert.deepEqual(harness.session.history().at(-1)!.content, [{ type: "text", text: "Il provider ha rifiutato la richiesta." }]);
});
