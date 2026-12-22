import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { runTurn } from "../src/core/agent.js";
import { buildConfig } from "../src/core/config.js";
import { Session } from "../src/core/session.js";
import { createUserInbox } from "../src/core/user-inbox.js";
import { ToolRegistry } from "../src/tools/registry.js";
import type { CompletionRequest, Provider, Tool, ToolContext, ToolHandlerOutput } from "../src/core/types.js";
import { MemoryStore } from "../src/gobidgroup/memory-store.js";
import { GobidGroupPlanStore } from "../src/gobidgroup/plan-store.js";
import { contextLearningIdentity } from "../src/gobidgroup/context-learning-identity.js";
import { projectMemoryScopes, clearContextScopeIndexes } from "../src/gobidgroup/context-scope-index.js";
import { loadContextStoreSnapshot, invalidateContextSnapshots } from "../src/gobidgroup/context-snapshot.js";
import { localExtension } from "./support/local-extension.js";
import type { ExtensionAPI } from "../src/extensions/types.js";

test("the next provider request sees new memory and steering while its system prefix stays stable", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "talos-live-context-"));
  const env = { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_CTX_LEARN: "0", TALOS_ROOM_COMPACT: "never", TALOS_CONTEXT_PACK_INLINE: "1" };
  const config = buildConfig({ cwd, env });
  const session = Session.create(config.sessionDir, "live-context");
  const tools = new ToolRegistry();
  const inbox = createUserInbox();
  tools.register({ name: "store_fact", description: "fixture", schema: {}, handler: async () => {
    MemoryStore.open(config.sessionDir, session.id).append({ type: "note.added", domain: "system", subject: "protocollo beta",
      summary: "BETA-FRESH-EVIDENCE protocollo confermato 728", payload: {} });
    inbox.push("Correzione: analizza il protocollo beta e la nuova evidenza 728.");
    return "fact stored";
  } });
  const requests: CompletionRequest[] = [];
  const provider: Provider = { id: "live-test", models: [], async complete(request) {
    requests.push(request);
    return requests.length === 1 ? { text: "", toolCalls: [{ type: "tool_call", name: "store_fact", input: {}, id: "store" }], stopReason: "tool_use" }
      : { text: "Protocollo beta verificato.", toolCalls: [], stopReason: "end" };
  } };
  await runTurn({ provider, session, tools, config, env, inbox, confirm: async () => true }, "Analizza il protocollo alfa.", () => {}, new AbortController().signal);
  assert.equal(requests.length, 2);
  assert.equal(requests[0]!.system, requests[1]!.system);
  assert.doesNotMatch(requests[0]!.turnContext ?? "", /BETA-FRESH-EVIDENCE/);
  assert.match(requests[1]!.turnContext ?? "", /BETA-FRESH-EVIDENCE/);
  assert.match(requests[1]!.turnContext ?? "", /protocollo beta/);
  assert.match(JSON.stringify(requests[1]!.messages), /Correzione: analizza/);
});

test("project scope additions and removals propagate through external filesystem notifications", async () => {
  clearContextScopeIndexes();
  const dir = mkdtempSync(join(tmpdir(), "talos-scope-watch-"));
  const frames = join(dir, "context-fabric");
  mkdirSync(frames);
  const frame = join(frames, "worker.json");
  writeFileSync(frame, JSON.stringify({ projectKey: "a", updatedAt: 1, receipt: { memoryScopeId: "worker" } }));
  assert.deepEqual(projectMemoryScopes(dir, "a"), ["worker"]);
  writeFileSync(frame, JSON.stringify({ projectKey: "b", updatedAt: 2, receipt: { memoryScopeId: "worker" } }));
  for (let tries = 0; tries < 30 && projectMemoryScopes(dir, "b").length === 0; tries++) await new Promise((done) => setTimeout(done, 20));
  assert.deepEqual(projectMemoryScopes(dir, "a"), []);
  assert.deepEqual(projectMemoryScopes(dir, "b"), ["worker"]);
  rmSync(frame);
  assert.deepEqual(projectMemoryScopes(dir, "b"), []);
  clearContextScopeIndexes();
});

test("worker packet and retrieval use the parent's canonical task ids and revision", () => {
  invalidateContextSnapshots();
  const dir = mkdtempSync(join(tmpdir(), "talos-shared-plan-"));
  const plan = GobidGroupPlanStore.open(dir, "parent");
  plan.setCastle("api", "API", ["PARENT-TASK-728 validate the protocol"]);
  const snapshot = loadContextStoreSnapshot({ sessionDir: dir, scopeId: "worker", planScopeId: "parent", projectKey: "project" });
  assert.match(snapshot.packet(12000), /PARENT-TASK-728/);
  const task = snapshot.retrieve("PARENT-TASK-728", 1)[0]!.candidate;
  assert.equal(task.scopeId, "parent");
  assert.equal(task.id.startsWith("api/"), true);
});

test("deep tuning uses the runtime project and real clock; Vision never guesses without a question channel", { skip: !localExtension("self-improve-deep") || !localExtension("vision/index") }, async () => {
  const deepExtension = await localExtension("self-improve-deep")!(), visionExtension = await localExtension("vision/index")!();
  const dir = mkdtempSync(join(tmpdir(), "talos-learning-tool-"));
  const registered = new Map<string, Tool>();
  const api = { registerTool: (tool: Tool) => registered.set(tool.name, tool), registerCommand: () => {}, log: () => {} } as unknown as ExtensionAPI;
  await deepExtension(api);
  await visionExtension(api);
  const identity = contextLearningIdentity(dir, { TALOS_CTX_LEARN_SCOPE: "my-baseline" });
  const ctx: ToolContext = { cwd: dir, sessionDir: dir, sessionId: "worker", roomStoreId: "team", contextLearning: identity,
    signal: new AbortController().signal, confirm: async () => { throw new Error("no write expected"); } };
  const before = Date.now();
  const result = await registered.get("self_improve_deep")!.handler({ perturbations: 0, top: 1 }, ctx) as ToolHandlerOutput;
  assert.notEqual(result.isError, true, result.output);
  const data = result.structuredContent!;
  assert.equal(data["storeId"], identity.storeId);
  assert.equal(data["scope"], identity.scope);
  assert.equal(data["memoryScopeId"], "team");
  assert.equal(data["persist"], false);
  assert.ok(Number(data["now"]) >= before && Number(data["now"]) <= Date.now());
  assert.equal(existsSync(join(dir, identity.storeId + ".tuner.json")), false);
  const vision = await registered.get("vision_edit")!.handler({}, ctx) as ToolHandlerOutput;
  assert.equal(vision.isError, true);
  assert.match(vision.output!, /manca il canale delle domande/);
});
