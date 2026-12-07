import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  resourcesRequiringTrust,
  readTrustStore,
  writeTrustDecision,
  savedDecision,
  parseDefaultTrust,
  resolveProjectTrust,
} from "../src/core/trust.js";

function projectWithResource(): string {
  const cwd = mkdtempSync(join(tmpdir(), "talos-trust-"));
  mkdirSync(join(cwd, ".talos"), { recursive: true });
  writeFileSync(join(cwd, ".talos", "settings.json"), "{}");
  return cwd;
}

test("resourcesRequiringTrust: rileva .talos/settings.json", () => {
  const cwd = projectWithResource();
  assert.deepEqual(resourcesRequiringTrust(cwd), [".talos/settings.json"]);
});

test("resourcesRequiringTrust: rileva le risorse project-local Pi", () => {
  const cwd = mkdtempSync(join(tmpdir(), "talos-trust-pi-"));
  mkdirSync(join(cwd, ".pi"), { recursive: true });
  writeFileSync(join(cwd, ".pi", "settings.json"), JSON.stringify({ packages: [] }));
  assert.deepEqual(resourcesRequiringTrust(cwd), [".pi/settings.json"]);
});

test("resourcesRequiringTrust: progetto pulito -> nessuna risorsa", () => {
  const cwd = mkdtempSync(join(tmpdir(), "talos-clean-"));
  assert.equal(resourcesRequiringTrust(cwd).length, 0);
});

test("parseDefaultTrust: valori validi e fallback ask", () => {
  assert.equal(parseDefaultTrust("trust"), "trust");
  assert.equal(parseDefaultTrust("deny"), "deny");
  assert.equal(parseDefaultTrust(undefined), "ask");
  assert.equal(parseDefaultTrust("boh"), "ask");
});

test("writeTrustDecision + readTrustStore + savedDecision (ancestor)", () => {
  const configDir = mkdtempSync(join(tmpdir(), "talos-cfg-"));
  const env = { TALOS_CONFIG_DIR: configDir } as unknown as NodeJS.ProcessEnv;
  const cwd = join(tmpdir(), "talos-proj-x");
  writeTrustDecision(env, cwd, "trust");
  const store = readTrustStore(env);
  assert.equal(savedDecision(store, cwd), "trust");
  assert.equal(savedDecision(store, join(cwd, "sub", "dir")), "trust");
});

test("resolveProjectTrust: nessuna risorsa -> trusted senza prompt", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "talos-clean-"));
  const r = await resolveProjectTrust({ cwd, env: {} as NodeJS.ProcessEnv, defaultTrust: "ask" });
  assert.equal(r.trusted, true);
  assert.equal(r.persist, false);
});

test("resolveProjectTrust: default trust -> trusted senza prompt", async () => {
  const cwd = projectWithResource();
  const r = await resolveProjectTrust({ cwd, env: {} as NodeJS.ProcessEnv, defaultTrust: "trust" });
  assert.equal(r.trusted, true);
});

test("resolveProjectTrust: default deny -> non fidato", async () => {
  const cwd = projectWithResource();
  const r = await resolveProjectTrust({ cwd, env: {} as NodeJS.ProcessEnv, defaultTrust: "deny" });
  assert.equal(r.trusted, false);
});

test("resolveProjectTrust: ask interattivo usa il prompt e marca persist", async () => {
  const configDir = mkdtempSync(join(tmpdir(), "talos-cfg-"));
  const cwd = projectWithResource();
  const env = { TALOS_CONFIG_DIR: configDir } as unknown as NodeJS.ProcessEnv;
  const r = await resolveProjectTrust({ cwd, env, defaultTrust: "ask", prompt: async () => true });
  assert.equal(r.trusted, true);
  assert.equal(r.persist, true);
});

test("resolveProjectTrust: ask non interattivo -> deny sicuro", async () => {
  const cwd = projectWithResource();
  const r = await resolveProjectTrust({ cwd, env: {} as NodeJS.ProcessEnv, defaultTrust: "ask" });
  assert.equal(r.trusted, false);
});
