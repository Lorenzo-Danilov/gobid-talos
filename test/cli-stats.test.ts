import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultSessionDir } from "../src/core/env-paths.js";
import { rememberProjectFolder } from "../src/core/project-folders.js";
import { Session } from "../src/core/session.js";
import { saveSessionUsage, type SessionUsageRecord } from "../src/core/session-usage.js";
import { runStatsCommand } from "../src/tui/cli-stats.js";

const estimate = (model: string, input: number, output: number) => model === "acme/priced"
  ? { inputCost: input / 1e6, outputCost: output / 1e6, totalCost: (input + output) / 1e6, known: true } : { inputCost: 0, outputCost: 0, totalCost: 0, known: false };

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "talos-stats-")), env = { HOME: root, TALOS_CONFIG_DIR: join(root, "config") } as NodeJS.ProcessEnv;
  const project = (name: string) => {
    const cwd = join(root, name), dir = defaultSessionDir(cwd, env);
    mkdirSync(cwd);
    const session = Session.create(dir);
    session.append({ role: "user", content: [{ type: "text", text: "hi" }] });
    rememberProjectFolder({ cwd, sessionDir: dir }, env);
    const use = (id: string, model: string, usage: SessionUsageRecord["usage"], at = Date.now()) => assert.ok(saveSessionUsage(dir, session.id, { id, sessionId: session.id, model, providerId: model.split("/")[0]!, at, usage }));
    return { cwd, use };
  };
  const run = async (cwd: string, ...argv: string[]) => {
    const out: string[] = [];
    assert.equal(await runStatsCommand(argv, { env, cwd, columns: 100, tr: (_it, en) => en, write: text => { out.push(text); }, warn: () => {} }, estimate), 0);
    return out.join("\n");
  };
  return { root, project, run };
}

test("talos stats adds up tokens and costs by model and by project", async () => {
  const { project, run } = fixture(), one = project("one"), two = project("two");
  one.use("a", "acme/priced", { inputTokens: 1_000_000, outputTokens: 500_000, cacheReadTokens: 500_000 });
  one.use("b", "acme/mystery", { inputTokens: 10, outputTokens: 5 });
  two.use("a", "acme/priced", { inputTokens: 1_000_000, outputTokens: 500_000 });
  two.use("c", "claude-code/opus", { inputTokens: 7, outputTokens: 3, costUsd: 9 });
  two.use("d", "openrouter/x", { inputTokens: 1, outputTokens: 1, costUsd: 0.5 });
  const data = JSON.parse(await run(one.cwd, "--json"));
  const model = (name: string) => data.models.find((item: { model: string }) => item.model === name);
  assert.equal(data.total.calls, 4);
  assert.deepEqual(model("acme/mystery"), { model: "acme/mystery", calls: 1, inputTokens: 10, cachedTokens: 0, outputTokens: 5, costUsd: null, callsWithoutPrice: 1, subscriptionCalls: 0 });
  assert.equal(model("acme/priced").calls, 1); assert.equal(model("claude-code/opus").costUsd, null); assert.equal(model("openrouter/x").costUsd, 0.5);
  assert.deepEqual(data.projects.map((item: { project: string }) => item.project).sort(), [one.cwd, two.cwd].sort());
  assert.equal(JSON.parse(await run(one.cwd, "--json", "-C", two.cwd)).projects.length, 1);
});

test("the table says when a price is not known instead of showing zero", async () => {
  const { project, run } = fixture(), one = project("one");
  one.use("a", "acme/mystery", { inputTokens: 1200, outputTokens: 5 });
  one.use("b", "claude-code/opus", { inputTokens: 7, outputTokens: 3 });
  const text = await run(one.cwd);
  assert.match(text, /acme\/mystery +1 +1\.200 +0 +5 +not known/);
  assert.match(text, /claude-code\/opus .*subscription/);
  assert.match(text, /~\/one/);
});

test("--days counts only recent calls and an empty archive says so", async () => {
  const { project, run } = fixture(), one = project("one");
  assert.match(await run(one.cwd), /No usage recorded/);
  one.use("old", "acme/priced", { inputTokens: 1, outputTokens: 1 }, Date.now() - 5 * 86_400_000);
  one.use("new", "acme/priced", { inputTokens: 1, outputTokens: 1 });
  assert.equal(JSON.parse(await run(one.cwd, "--json", "--days", "2")).total.calls, 1);
  assert.equal(JSON.parse(await run(one.cwd, "--json", "--days", "9")).total.calls, 2);
  await assert.rejects(run(one.cwd, "--days", "0"), /--days/);
});
