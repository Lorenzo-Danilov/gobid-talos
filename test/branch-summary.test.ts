import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentDeps } from "../src/core/agent.js";
import { branchNodes, continueFrom, summarizeBranch } from "../src/core/branch-summary.js";
import { buildConfig } from "../src/core/config.js";
import { Session } from "../src/core/session.js";
import type { CompletionRequest, Message, Provider } from "../src/core/types.js";
import { ToolRegistry } from "../src/tools/registry.js";

const say = (role: "user" | "assistant", text: string): Message => ({ role, content: [{ type: "text", text }] });

function setup(t: TestContext, reply = "fatto A, resta B") {
  const cwd = mkdtempSync(join(tmpdir(), "branch-summary-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const env = { TALOS_NO_GLOBAL_CONFIG: "1" }, requests: CompletionRequest[] = [];
  const config = { ...buildConfig({ cwd, env }), model: "finto/m" }, session = Session.create(config.sessionDir, "ramo");
  const provider: Provider = { id: "finto", models: ["m"], async complete(request) { requests.push(request); return { text: reply, toolCalls: [], stopReason: "end" }; } };
  const nodes = [say("user", "prima"), say("assistant", "ok prima"), say("user", "seconda"), say("assistant", "ok seconda")].map(message => session.append(message));
  const deps = { config, env, session, provider, tools: new ToolRegistry(), confirm: async () => true } as AgentDeps;
  return { deps, session, nodes, requests, dir: config.sessionDir, sent: () => JSON.stringify(requests.at(-1)!.messages), signal: new AbortController().signal };
}

test("the summary covers only the abandoned part and starts the new branch", async t => {
  const h = setup(t), target = h.nodes[1]!.id;
  const summary = await summarizeBranch(h.deps, target, h.signal);
  assert.match(h.sent(), /seconda/); assert.doesNotMatch(h.sent(), /ok prima/); assert.equal(h.session.head, h.nodes[3]!.id);
  assert.equal(await continueFrom(h.deps, target, { summary, filesRestored: false }, h.signal), true);
  const again = Session.load(h.dir, "ramo").history();
  assert.equal(again.length, 3); assert.equal(again[2]!.isMeta, true);
  assert.match(JSON.stringify(again[2]), /ancora su disco.*fatto A, resta B/);
  await continueFrom(h.deps, target, { summary, filesRestored: true }, h.signal);
  assert.match(JSON.stringify(h.session.history().at(-1)), /tornati com'erano/);
});

test("without a summary the chat only moves", async t => {
  const h = setup(t);
  assert.equal(await continueFrom(h.deps, null, { filesRestored: true }, h.signal), true);
  assert.equal(h.session.head, null); assert.equal(h.session.nodeCount, 4);
  assert.equal(await continueFrom(h.deps, "manca", { filesRestored: true }, h.signal), false);
});

test("an empty or interrupted summary leaves the chat where it was", async t => {
  const h = setup(t, ""), head = h.session.head;
  await assert.rejects(summarizeBranch(h.deps, h.nodes[0]!.id, h.signal), /non ha scritto/);
  await assert.rejects(summarizeBranch(h.deps, h.nodes[0]!.id, AbortSignal.abort()), /abort/i);
  assert.equal(h.session.head, head);
});

test("moving forward or staying abandons nothing", async t => {
  const h = setup(t), leaf = h.nodes[3]!.id;
  assert.equal(branchNodes(h.session, leaf).length, 0);
  h.session.checkout(h.nodes[1]!.id);
  assert.equal(branchNodes(h.session, leaf).length, 0);
  await assert.rejects(summarizeBranch(h.deps, leaf, h.signal), /nulla da riassumere/);
});

test("an earlier compaction is reused instead of sending the old messages again", async t => {
  const h = setup(t);
  h.session.compact("vecchio riassunto", h.nodes[2]!.id, 10);
  await summarizeBranch(h.deps, null, h.signal);
  assert.match(h.sent(), /vecchio riassunto/); assert.doesNotMatch(h.sent(), /ok prima/); assert.match(h.sent(), /ok seconda/);
});
