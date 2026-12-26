import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bootstrap } from "../src/core/bootstrap.js";
import { parseCliArgs } from "../src/core/cli-args.js";
import { offlineMode } from "../src/core/offline.js";
import { fetchReleaseNotes } from "../src/core/release-notes.js";
import { updatePolicyState } from "../src/core/update-policy.js";
import { _resetModelsDevCache, loadModelsDev } from "../src/providers/models-dev.js";
import { fetchOpenRouterModels } from "../src/providers/openrouter.js";
import { offerStartupUpdate } from "../src/tui/talos-update.js";
import { resumeCommand } from "../src/core/program-resume.js";

function watchNetwork(t: TestContext): string[] {
  const addresses: string[] = [], original = globalThis.fetch;
  globalThis.fetch = (async (input: unknown) => { addresses.push(String(input)); throw new Error("no network"); }) as unknown as typeof fetch;
  t.after(() => { globalThis.fetch = original; });
  return addresses;
}

test("offline mode leaves the network alone but keeps the saved model catalog", async t => {
  const addresses = watchNetwork(t), root = mkdtempSync(join(tmpdir(), "talos-offline-")), cache = join(root, "cache");
  mkdirSync(cache);
  writeFileSync(join(cache, "models.dev.json"), JSON.stringify({ fetchedAt: 1, data: { acme: { id: "acme", name: "Acme", models: { one: { id: "one", name: "One", limit: { context: 1000, output: 100 } } } } } }));
  const env = { HOME: root, TALOS_CONFIG_DIR: root, TALOS_OFFLINE: "1" } as NodeJS.ProcessEnv;
  _resetModelsDevCache();
  t.after(_resetModelsDevCache);
  assert.equal((await loadModelsDev(env, { force: true })).hasModels(), true);
  assert.deepEqual(await fetchOpenRouterModels(env, { force: true }), []);
  assert.equal(await fetchReleaseNotes({ env, cwd: root, run: async () => { addresses.push("gh"); return "[]"; } }), null);
  assert.equal(updatePolicyState(env, [root]).policy, "disable");
  assert.equal(await offerStartupUpdate(parseCliArgs(["--offline"]), env, { isTTY: true, method: "git", check: async () => { addresses.push("check"); return null; } }), null);
  assert.deepEqual(addresses, []);
});

test("offline mode asks only local providers for their models", async t => {
  const addresses = watchNetwork(t), root = mkdtempSync(join(tmpdir(), "talos-offline-")), cwd = join(root, "repo");
  mkdirSync(cwd);
  const harness = await bootstrap({ cwd, env: { HOME: root, TALOS_CONFIG_DIR: join(root, "config"), TALOS_OFFLINE: "1", OPENAI_API_KEY: "fake", LMSTUDIO_HOST: "http://127.0.0.1:9/v1", TALOS_WORKSPACE_SESSIONS: "0" } });
  try {
    await harness.refreshModels({ force: true }).catch(() => {});
    assert.ok(addresses.length > 0);
    assert.deepEqual(addresses.filter(address => !/127\.0\.0\.1|localhost/.test(address)), []);
  } finally { await harness.dispose?.(); }
});

test("--offline is off by default and is kept when the chat is reopened", () => {
  assert.equal(parseCliArgs(["--offline"]).offline, true);
  assert.equal(offlineMode({}), false); assert.equal(offlineMode({ TALOS_OFFLINE: "0" }), false);
  assert.ok(resumeCommand({ sessionId: "s1", cwd: "/repo", launchCwd: "/repo", roots: [], userEnv: {}, env: { TALOS_OFFLINE: "1" } })?.includes("--offline"));
});
