import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { HostFilePolicy, ToolContext } from "../src/core/types.js";
import { maskEnvText, redactSecrets, secretFileKind } from "../src/core/secrets.js";
import { editTool, grepTool, readTool } from "../src/tools/builtin.js";

const OPENAI = "sk-proj-" + "A".repeat(40);
const STRIPE = "sk_live_" + "B".repeat(24);
const ENV = [
  "# chiavi del progetto",
  `OPENAI_API_KEY=${OPENAI}`,
  "STRIPE_SECRET_KEY=",
  `export DATABASE_URL="postgres://utente:passwordfinta@localhost:5432/app"`,
  "PORT=4100",
  "",
].join("\n");

function workspace() {
  const cwd = mkdtempSync(join(tmpdir(), "talos-secret-masking-"));
  writeFileSync(join(cwd, ".env"), ENV);
  writeFileSync(join(cwd, ".env.example"), "OPENAI_API_KEY=\n");
  writeFileSync(join(cwd, "config.json"), JSON.stringify({ name: "app", stripeKey: STRIPE }, null, 2));
  writeFileSync(join(cwd, "id_ed25519"), "-----BEGIN OPENSSH PRIVATE KEY-----\nAAAAfinta\n-----END OPENSSH PRIVATE KEY-----\n");
  return cwd;
}

const ctx = (cwd: string, extra: Partial<ToolContext> = {}): ToolContext => ({
  cwd, signal: new AbortController().signal, confirm: async () => true, env: {}, ...extra,
});
const text = (value: unknown) => typeof value === "string" ? value : String((value as { output?: string }).output ?? "");

test("maskEnvText tiene nomi e commenti e dice solo se e com'e' impostato un valore", () => {
  const masked = maskEnvText(ENV);
  assert.match(masked, /^# chiavi del progetto$/m);
  assert.match(masked, /^OPENAI_API_KEY=<segreto: 48 caratteri, inizia con "sk-proj-">$/m);
  assert.match(masked, /^STRIPE_SECRET_KEY=<vuota>$/m);
  assert.match(masked, /^export DATABASE_URL=<segreto: 50 caratteri, inizia con "postgres:\/\/">$/m);
  assert.match(masked, /^PORT=<segreto: 4 caratteri>$/m);
  assert.doesNotMatch(masked, /AAAA|passwordfinta|4100/);
});

test("riconosce i file di segreti e lascia leggibili i modelli", () => {
  assert.equal(secretFileKind("/p/.env"), "env");
  assert.equal(secretFileKind("/p/.env.production"), "env");
  assert.equal(secretFileKind("/p/prod.env"), "env");
  assert.equal(secretFileKind("/p/.dev.vars"), "env");
  assert.equal(secretFileKind("/p/.env.example"), null);
  assert.equal(secretFileKind("/p/id_ed25519"), "key");
  assert.equal(secretFileKind("/p/cert.pem"), "key");
  assert.equal(secretFileKind("/p/src/env.ts"), null);
});

test("read_file mostra un .env mascherato e copre le chiavi negli altri file", async (t) => {
  const cwd = workspace();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));

  const env = text(await readTool.handler({ path: ".env" }, ctx(cwd)));
  assert.match(env, /OPENAI_API_KEY=<segreto: 48 caratteri, inizia con "sk-proj-">/);
  assert.match(env, /valori mascherati/);
  assert.doesNotMatch(env, /AAAA|passwordfinta/);

  assert.match(text(await readTool.handler({ path: ".env.example" }, ctx(cwd))), /OPENAI_API_KEY=\n?/);

  const config = text(await readTool.handler({ path: "config.json" }, ctx(cwd)));
  assert.match(config, /"name": "app"/);
  assert.match(config, /<segreto: 32 caratteri, inizia con "sk_live_">/);
  assert.doesNotMatch(config, /BBBB/);

  const key = text(await readTool.handler({ path: "id_ed25519" }, ctx(cwd)));
  assert.match(key, /contenuto non mostrato/);
  assert.doesNotMatch(key, /AAAAfinta/);
});

test("grep non conferma a pezzi il valore di un segreto", async (t) => {
  const cwd = workspace();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));

  const byName = text(await grepTool.handler({ pattern: "OPENAI_API_KEY" }, ctx(cwd)));
  assert.match(byName, /\.env:2: OPENAI_API_KEY=<segreto/);
  assert.doesNotMatch(byName, /AAAA/);
  assert.match(text(await grepTool.handler({ pattern: "sk-proj-AAAA" }, ctx(cwd))), /nessuna corrispondenza/);
  assert.match(text(await grepTool.handler({ pattern: "sk_live_BBB" }, ctx(cwd))), /nessuna corrispondenza/);
  assert.match(text(await grepTool.handler({ pattern: "passwordfinta" }, ctx(cwd))), /nessuna corrispondenza/);
});

test("edit_file su un .env chiede conferma prima di cercare e non distingue i casi", async (t) => {
  const cwd = workspace();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const asked: string[] = [];

  const refused = await editTool.handler({ path: ".env", old_string: "sk-proj-AAAA", new_string: "x" },
    ctx(cwd, { confirm: async (action) => { asked.push(action); return false; } }));
  assert.match(text(refused), /rifiutata/);
  assert.deepEqual(asked, ["edit_file"]);

  const guessed = text(await editTool.handler({ path: ".env", old_string: "sk-proj-AAAA", new_string: "x" }, ctx(cwd)));
  const wrong = text(await editTool.handler({ path: ".env", old_string: "sk-proj-ZZZZ", new_string: "x" }, ctx(cwd)));
  assert.match(guessed, /modificato/);
  assert.match(wrong, /non applicabile a questo file di segreti/);
  assert.ok(readFileSync(join(cwd, ".env"), "utf8").includes("OPENAI_API_KEY=x"));

  assert.match(text(await editTool.handler({ path: ".env", old_string: "PORT=4100", new_string: "PORT=4200" }, ctx(cwd))), /modificato/);
  assert.ok(readFileSync(join(cwd, ".env"), "utf8").includes("PORT=4200"));
});

test("l'host decide quali file sono di segreti, TALOS_SECRET_MASK=0 spegne la convenzione", async (t) => {
  const cwd = workspace();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  writeFileSync(join(cwd, "credenziali.txt"), "TOKEN=abcdefghijklmnop\n");
  const filePolicy: HostFilePolicy = { secret: path => path.endsWith("credenziali.txt") };

  const hostSecret = text(await readTool.handler({ path: "credenziali.txt" }, ctx(cwd, { filePolicy })));
  assert.match(hostSecret, /TOKEN=<segreto: 16 caratteri>/);
  assert.doesNotMatch(hostSecret, /abcdefgh/);

  const raw = text(await readTool.handler({ path: ".env" }, ctx(cwd, { env: { TALOS_SECRET_MASK: "0" } })));
  assert.match(raw, /sk-proj-AAAA/);
});

test("redactSecrets copre una chiave privata per intero", () => {
  const out = redactSecrets("prima\n-----BEGIN RSA PRIVATE KEY-----\nMIIEfinto\n-----END RSA PRIVATE KEY-----\ndopo");
  assert.match(out, /^prima\n<chiave privata: \d+ caratteri, contenuto non mostrato>\ndopo$/);
});
