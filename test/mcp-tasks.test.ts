import { test } from "node:test";
import assert from "node:assert/strict";
import { McpTasks } from "../src/mcp/tasks.js";
import { runtimeEvents } from "../src/core/runtime-events.js";

test("remote MCP task polls status, delivers a background completion and isolates cancellation", async () => {
  const lifetime = new AbortController(); let get = 0;
  const manager = new McpTasks("fixture", async method => {
    if (method === "tasks/get") return ++get === 1 ? { resultType: "complete", taskId: "job", status: "working", pollIntervalMs: 250 }
      : { resultType: "complete", taskId: "job", status: "completed", result: { content: [{ type: "text", text: "Built" }] } };
    return {};
  }, lifetime.signal, "/tmp");
  try {
    const initial = await manager.start({ taskId: "job" }, "owner", true);
    assert.match(JSON.stringify(initial), /background/);
    await assert.rejects(manager.cancel("job", "other", lifetime.signal), /appartenente/);
    const until = Date.now() + 1500;
    while (!runtimeEvents.has("owner") && Date.now() < until) await new Promise(resolve => setTimeout(resolve, 10));
    const event = runtimeEvents.drain("owner")[0]; assert.equal(event?.source, "mcp_task"); assert.match(JSON.stringify(event?.data), /Built/);
    assert.equal(manager.list("owner")[0]?.status, "completed"); assert.equal(manager.list("other").length, 0);
  } finally { lifetime.abort(); }
});

test("remote MCP task handles elicitation and roots before returning its actual result", async () => {
  const lifetime = new AbortController(); let answered = false;
  const manager = new McpTasks("fixture", async (method, params) => {
    if (method === "tasks/update") { assert.match(JSON.stringify(params), /accept/); assert.match(JSON.stringify(params), /file:/); answered = true; return {}; }
    return answered ? { resultType: "complete", taskId: "input", status: "completed", result: { content: [{ type: "text", text: "Done" }] } }
      : { resultType: "complete", taskId: "input", status: "input_required", pollIntervalMs: 250, inputRequests: {
        form: { method: "elicitation/create", params: { requestedSchema: { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"] } } },
        root: { method: "roots/list" },
      } };
  }, lifetime.signal, "/tmp");
  try {
    const result = await manager.start({ taskId: "input" }, "owner", false, { prompt: async () => '{"ok":true}' });
    assert.match(JSON.stringify(result), /Done/); assert.equal(answered, true);
  } finally { lifetime.abort(); }
});

test("remote results survive reconnect and are retrieved in bounded session-owned pages", async () => {
  const { mkdtempSync } = await import("node:fs"), { tmpdir } = await import("node:os"), { join } = await import("node:path");
  const root = mkdtempSync(join(tmpdir(), "mcp-persist-")), env = { ...process.env, TALOS_CONFIG_DIR: root }, lifetime = new AbortController();
  const manager = new McpTasks("durable", async () => ({ resultType: "complete", taskId: "job", status: "completed", result: { content: [{ type: "text", text: "x".repeat(70000) }] } }), lifetime.signal, root, env);
  await manager.start({ taskId: "job" }, "owner", false); assert.equal(manager.list("owner")[0]?.result, undefined);
  lifetime.abort();
  const restored = new McpTasks("durable", async () => ({}), new AbortController().signal, root, env);
  assert.equal(restored.list("owner")[0]?.status, "completed"); assert.equal(restored.result("job", "owner").text.length, 24000);
  assert.ok(restored.result("job", "owner", 24000).total > 70000); assert.throws(() => restored.result("job", "other"), /appartenente/);
});

test("a late polling response cannot resurrect a cancelled remote task", async () => {
  let release!: (answer: unknown) => void;
  const lifetime = new AbortController(), manager = new McpTasks("race", async method => method === "tasks/get" ? new Promise(done => { release = done; }) : {}, lifetime.signal, "/tmp");
  await manager.start({ taskId: "race" }, "owner", true); await manager.cancel("race", "owner", lifetime.signal);
  release({ resultType: "complete", taskId: "race", status: "working" }); await new Promise(done => setTimeout(done, 20));
  assert.equal(manager.list("owner")[0]?.status, "cancelled"); lifetime.abort(); runtimeEvents.drain("owner");
});
