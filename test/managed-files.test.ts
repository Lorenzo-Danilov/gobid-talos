import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { managedAllowFiles, managedPolicy, managedPolicyFiles, managedPolicyPath, permittedModel } from "../src/core/managed-policy.js";

function system(t: TestContext, files: Readonly<Record<string, unknown>>) {
  const root = mkdtempSync(join(tmpdir(), "managed-files-")), file = join(root, "managed.json"), folder = join(root, "managed.d");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(folder);
  for (const [name, value] of Object.entries(files)) writeFileSync(name === "managed.json" ? file : join(folder, name), typeof value === "string" ? value : JSON.stringify(value));
  const chosen = join(root, "chosen.json");
  writeFileSync(chosen, JSON.stringify({ limits: { turns: 1 } }));
  return { file, folder, chosen, env: { TALOS_MANAGED_PERMISSIONS: chosen } as NodeJS.ProcessEnv };
}

test("files next to the system one add up and the strictest rule wins whatever the order", t => {
  const { file, folder, env } = system(t, {
    "managed.json": { allowedModels: ["openai/*", "anthropic/*"], limits: { turns: 50 } },
    "20-team.json": { deniedModels: ["openai/gpt-4*"], limits: { turns: 80, costUsd: 3 } },
    "10-security.json": { allowedModels: ["openai/*"], permissionModes: [], sandbox: { enabled: true }, hooks: { audit: { event: "PreToolUse", command: "true" } } },
    "notes.txt": "ignored", ".hidden.json": "{",
  });
  assert.deepEqual(managedPolicyFiles(env, file), [file, join(folder, "10-security.json"), join(folder, "20-team.json")]);
  assert.deepEqual(managedAllowFiles(env, file).length, 3);
  const policy = managedPolicy(env, file);
  assert.deepEqual(policy.limits, { turns: 50, costUsd: 3 });
  assert.deepEqual(policy.permissionModes, []);
  assert.equal(policy.sandbox?.enabled, true);
  assert.deepEqual(Object.keys(policy.hooks), ["audit"]);
  assert.deepEqual(["openai/o3", "openai/gpt-4.1", "anthropic/claude"].map(model => permittedModel(env, model, policy)), [true, false, false]);
});

test("the folder alone is enough and hides the file a user can choose", t => {
  const { file, folder, env } = system(t, { "only.json": { limits: { turns: 9 } } });
  assert.equal(managedPolicyPath(env, file), join(folder, "only.json"));
  assert.equal(managedPolicy(env, file).limits?.turns, 9);
});

test("an empty folder leaves everything as before", t => {
  const { file, chosen, env } = system(t, {});
  assert.deepEqual(managedPolicyFiles(env, file), [chosen]);
  assert.equal(managedPolicy(env, file).limits?.turns, 1);
});

test("a broken file or a folder that cannot be listed stops instead of being skipped", t => {
  const broken = system(t, { "managed.json": {}, "bad.json": "{" });
  assert.throws(() => managedPolicy(broken.env, broken.file), /non leggibili in .*bad\.json/);
  const many = system(t, Object.fromEntries(Array.from({ length: 65 }, (_, index) => [`f${index}.json`, {}])));
  assert.throws(() => managedPolicy(many.env, many.file), /al massimo 64/);
});
