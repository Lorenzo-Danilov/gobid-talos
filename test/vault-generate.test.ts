import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { generateVaultValue, vaultGenerateTool } from "../src/tools/vault.js";
import { ProjectVault } from "../src/core/project-vault.js";
import type { ToolContext } from "../src/core/types.js";

function fixture(t: { after(fn: () => void): void }, confirm: ToolContext["confirm"] = async () => true) {
  const root = mkdtempSync(join(tmpdir(), "vault-generate-")), cwd = join(root, "app"); mkdirSync(cwd);
  const env = { ...process.env, TALOS_CONFIG_DIR: join(root, "private") };
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const ctx = { cwd, env, signal: new AbortController().signal, confirm } as unknown as ToolContext;
  return { ctx, store: new ProjectVault(cwd, env) };
}
const run = async (input: Record<string, unknown>, ctx: ToolContext) => {
  const result = await vaultGenerateTool.handler(input, ctx) as { output: string; isError?: boolean };
  return { ...result, data: JSON.parse(result.output) };
};

test("generated values follow kind and length", () => {
  for (let i = 0; i < 50; i++) {
    const p = generateVaultValue("password", 12);
    assert.equal(p.length, 12);
    assert.match(p, /[a-z]/); assert.match(p, /[A-Z]/); assert.match(p, /[2-9]/); assert.match(p, /[-_.!@#%+=]/);
    assert.match(generateVaultValue("passphrase-safe", 20), /^[A-Za-z2-9]{20}$/);
  }
  assert.match(generateVaultValue("hex", 16), /^[0-9a-f]{32}$/);
  assert.match(generateVaultValue("token", 32), /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(generateVaultValue("password", 24), generateVaultValue("password", 24));
});

test("vault_generate saves after confirmation and never returns the value", async t => {
  const actions: string[] = [];
  const f = fixture(t, async (action) => { actions.push(action); return true; });
  const r = await run({ name: "APP_PASSWORD", length: 30 }, f.ctx);
  assert.deepEqual(r.data, { status: "saved", name: "APP_PASSWORD", kind: "password", length: 30 });
  assert.deepEqual(actions, ["vault_generate"]);
  const value = f.store.resolve({ A: "APP_PASSWORD" }).A!;
  assert.equal(value.length, 30);
  assert.ok(!r.output.includes(value));
});

test("existing names need overwrite and denied confirmation saves nothing", async t => {
  const f = fixture(t);
  await run({ name: "KEY", kind: "token" }, f.ctx);
  const before = f.store.resolve({ A: "KEY" }).A;
  const exists = await run({ name: "KEY" }, f.ctx);
  assert.equal(exists.isError, true); assert.equal(exists.data.status, "exists");
  assert.equal(f.store.resolve({ A: "KEY" }).A, before);
  const replaced = await run({ name: "KEY", kind: "hex", overwrite: true }, f.ctx);
  assert.equal(replaced.data.status, "replaced");
  assert.notEqual(f.store.resolve({ A: "KEY" }).A, before);
  const denied = fixture(t, async () => false);
  const no = await run({ name: "OTHER" }, denied.ctx);
  assert.equal(no.isError, true); assert.deepEqual(denied.store.names(), []);
});

test("invalid input is rejected without writing", async t => {
  const f = fixture(t);
  await assert.rejects(() => vaultGenerateTool.handler({ name: "X", length: 8 }, f.ctx) as Promise<unknown>, /length/);
  await assert.rejects(() => vaultGenerateTool.handler({ name: "X", kind: "pin" }, f.ctx) as Promise<unknown>, /kind/);
  await assert.rejects(() => vaultGenerateTool.handler({ name: "X", value: "segreto" }, f.ctx) as Promise<unknown>, /accetta solo/);
  await assert.rejects(() => vaultGenerateTool.handler({ name: "1bad" }, f.ctx) as Promise<unknown>, /Nome/);
  assert.deepEqual(f.store.names(), []);
});
