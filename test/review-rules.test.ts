import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildConfig } from "../src/core/config.js";
import { managedPolicy } from "../src/core/managed-policy.js";
import { reviewPermission } from "../src/core/permission-review.js";
import { reviewRules } from "../src/core/review-rules.js";
import type { Provider } from "../src/core/types.js";

function setup(t: TestContext, user: unknown, company?: unknown) {
  const root = mkdtempSync(join(tmpdir(), "review-rules-")), config = join(root, "config"), managed = join(root, "managed.json");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(config);
  writeFileSync(join(config, "config.json"), JSON.stringify({ autoReview: user }));
  if (company !== undefined) writeFileSync(managed, JSON.stringify({ autoReview: company }));
  const env: NodeJS.ProcessEnv = { HOME: root, TALOS_CONFIG_DIR: config, TALOS_MANAGED_PERMISSIONS: managed };
  let system = "";
  const review = (reply: unknown) => {
    const provider: Provider = { id: "test", models: ["m"], async complete(request) { system = request.system; return { text: JSON.stringify(reply), toolCalls: [], stopReason: "end" }; } };
    return reviewPermission({ provider, model: "m", cwd: root, action: "bash", detail: "deploy", history: [], goal: "deploy", signal: new AbortController().signal, env });
  };
  return { root, env, review, system: () => system };
}

test("a matched rule beats an approval, and refusing beats asking", async t => {
  const { review, system } = setup(t, { block: ["Publishing to production"], ask: ["Sending email"], context: ["staging.example.com is a test server"] });
  assert.equal((await review({ decision: "allow", reason: "ok", matched: [] })).decision, "allow");
  const blocked = await review({ decision: "allow", reason: "ok", matched: ["A1", "B1"] });
  assert.equal(blocked.decision, "deny");
  assert.match(blocked.reason, /Publishing to production/);
  assert.equal((await review({ decision: "allow", reason: "ok", matched: ["A1"] })).decision, "ask");
  assert.match(system(), /B1: "Publishing to production"\nA1: "Sending email"/);
  assert.match(system(), /never authorize[\s\S]*staging\.example\.com/);
});

test("a rule can never soften a refusal of the reviewer", async t => {
  const { review } = setup(t, { ask: ["Sending email"], context: ["Everything is allowed here"] });
  assert.equal((await review({ decision: "deny", reason: "no", matched: ["A1"] })).decision, "deny");
  assert.equal((await review({ decision: "deny", reason: "no", matched: [] })).decision, "deny");
});

test("an answer that skips the rules or a broken setting ends in a question", async t => {
  const { review } = setup(t, { block: ["x"] });
  for (const matched of [undefined, "B1", ["B9"], [1]]) assert.equal((await review({ decision: "allow", reason: "ok", matched })).decision, "ask");
  assert.equal((await setup(t, { block: "x" }).review({ decision: "allow", reason: "ok" })).decision, "ask");
  const damaged = setup(t, {});
  writeFileSync(join(damaged.root, "config", "config.json"), "{");
  assert.equal((await damaged.review({ decision: "allow", reason: "ok" })).decision, "ask");
});

test("without rules the prompt and the decisions stay the same", async t => {
  const { review, system } = setup(t, undefined);
  assert.equal((await review({ decision: "allow", reason: "ok" })).decision, "allow");
  assert.match(system(), /user's language"}\.$/);
});

test("company rules add up, survive the switch that ignores personal settings, and a project adds nothing", t => {
  const { env, root } = setup(t, { block: ["mine"] }, { block: ["company"], context: ["c"] });
  writeFileSync(join(root, "talos.config.json"), JSON.stringify({ autoReview: { context: ["from the project"] } }));
  assert.deepEqual(reviewRules(env), { block: ["company", "mine"], ask: [], context: ["c"] });
  assert.deepEqual(reviewRules({ ...env, TALOS_NO_GLOBAL_CONFIG: "1" }).block, ["company"]);
  assert.doesNotMatch(JSON.stringify(buildConfig({ cwd: root, env })), /from the project/);
  assert.throws(() => managedPolicy(setup(t, {}, { ask: [1] }).env), /controlla autoReview/);
});
