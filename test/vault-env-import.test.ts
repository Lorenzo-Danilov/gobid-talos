import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { vaultEnvImportTool } from "../src/tools/vault-env-import.js";
import { vaultListTool } from "../src/tools/vault.js";
import { ProjectVault } from "../src/core/project-vault.js";
import { parseDotenv } from "../src/core/vault-env-links.js";
import type { ToolContext } from "../src/core/types.js";

function fixture(t: { after(fn: () => void): void }, extraEnv: Record<string, string> = {}) {
  const root = mkdtempSync(join(tmpdir(), "vault-env-")), cwd = join(root, "app"); mkdirSync(cwd);
  const env = { ...process.env, TALOS_CONFIG_DIR: join(root, "private"), ...extraEnv };
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const confirmations: string[] = [];
  const ctx = { cwd, env, fsRoots: [cwd], signal: new AbortController().signal,
    confirm: async (_action: string, detail: string) => { confirmations.push(detail); return true; } } as unknown as ToolContext;
  return { cwd, env, ctx, confirmations, store: new ProjectVault(cwd, env) };
}
const run = async (input: Record<string, unknown>, ctx: ToolContext) => {
  const result = await vaultEnvImportTool.handler(input, ctx) as { output: string; isError?: boolean };
  return { ...result, data: JSON.parse(result.output) };
};

test("parseDotenv legge export, virgolette, escape, commenti e valori su piu' righe", () => {
  const values = parseDotenv('export A=uno # nota\nB="due\\nrighe"\nC=\'tre #non commento\'\nD="multi\nriga"\n# E=no\nF=\n');
  assert.deepEqual({ ...values }, { A: "uno", B: "due\nrighe", C: "tre #non commento", D: "multi\nriga", F: "" });
});

test("vault_env_import crea il vault env dal .env senza mai restituire i valori", async t => {
  const f = fixture(t);
  writeFileSync(join(f.cwd, ".env"), "DATABASE_URL=postgres://u:pw@db/app\nAPI_TOKEN=tok-123456789\nEMPTY=\n");
  const r = await run({}, f.ctx);
  assert.equal(r.isError, undefined);
  assert.deepEqual(r.data.imported, ["DATABASE_URL", "API_TOKEN"]);
  assert.deepEqual(r.data.skipped, [{ name: "EMPTY", reason: "assente o vuota" }]);
  assert.doesNotMatch(r.output + f.confirmations.join(""), /tok-123456789|pw@db/);
  const listed = JSON.parse(await vaultListTool.handler({}, f.ctx).then(value => typeof value === "string" ? value : value.output));
  assert.deepEqual(listed.entries.find((entry: { name: string }) => entry.name === "API_TOKEN"),
    { name: "API_TOKEN", category: "env", source: ".env#API_TOKEN", linked: true, live: true });
  assert.doesNotMatch(JSON.stringify(listed), /tok-123456789/);
});

test("una voce collegata si rilegge dal file a ogni uso, anche subito dopo una modifica", async t => {
  const f = fixture(t);
  const file = join(f.cwd, ".env");
  writeFileSync(file, "API_TOKEN=primo-valore-123\n");
  await run({ names: ["API_TOKEN"] }, f.ctx);
  assert.equal(f.store.resolve({ T: "API_TOKEN" }).T, "primo-valore-123");
  writeFileSync(file, "API_TOKEN=secondo-valore-456\n");
  assert.equal(new ProjectVault(f.cwd, f.env).resolve({ T: "API_TOKEN" }).T, "secondo-valore-456");
  assert.ok(f.store.redactions().includes("secondo-valore-456"), "anche il valore nuovo viene mascherato");
  rmSync(file);
  assert.equal(f.store.resolve({ T: "API_TOKEN" }).T, "primo-valore-123", "senza file resta l'ultima copia salvata");
  assert.equal(f.store.entries()[0]?.live, false);
});

test("link=false salva una copia fissa e prefix rinomina le voci", async t => {
  const f = fixture(t);
  const file = join(f.cwd, ".env.staging");
  writeFileSync(file, "KEY=valore-fisso-1\n");
  const r = await run({ path: ".env.staging", prefix: "STAGING_", link: false }, f.ctx);
  assert.deepEqual(r.data.imported, ["STAGING_KEY"]);
  writeFileSync(file, "KEY=valore-cambiato-2\n");
  assert.equal(f.store.resolve({ K: "STAGING_KEY" }).K, "valore-fisso-1");
  assert.equal(f.store.entries()[0]?.category, "env");
});

test("from=process importa variabili d'ambiente e non sovrascrive i secret senza overwrite", async t => {
  const f = fixture(t, { DEPLOY_KEY: "deploy-key-abcdef" });
  f.store.set("DEPLOY_KEY", "inserita-a-mano");
  const blocked = await run({ from: "process", names: ["DEPLOY_KEY", "MISSING_VAR"] }, f.ctx);
  assert.equal(blocked.isError, true);
  assert.equal(blocked.data.status, "nothing");
  const r = await run({ from: "process", names: ["DEPLOY_KEY"], overwrite: true }, f.ctx);
  assert.deepEqual(r.data.imported, ["DEPLOY_KEY"]);
  assert.equal(f.store.resolve({ D: "DEPLOY_KEY" }).D, "deploy-key-abcdef");
  f.store.set("DEPLOY_KEY", "di-nuovo-a-mano");
  assert.equal(f.store.entries()[0]?.category, "secret", "un valore inserito a mano scollega la voce");
});

test("il file deve stare nella cartella del progetto e from=process vuole names", async t => {
  const f = fixture(t);
  await assert.rejects(run({ path: "../private/x.env" }, f.ctx));
  await assert.rejects(run({ from: "process" }, f.ctx), /names/);
  await assert.rejects(run({ value: "x" }, f.ctx), /mai valori/);
});
