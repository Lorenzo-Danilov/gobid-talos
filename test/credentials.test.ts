import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  applyStoredCredentials,
  deleteCredential,
  getCredential,
  loadCredentials,
  saveCredential,
} from "../src/core/credentials.js";
import { saveGlobalSettings } from "../src/core/settings.js";
import { globalConfigPath } from "../src/core/global-config-file.js";

function withHome(): { env: NodeJS.ProcessEnv; home: string } {
  const home = mkdtempSync(join(tmpdir(), "talos-cred-"));
  const env = { HOME: home, USERPROFILE: home } as NodeJS.ProcessEnv;
  return { env, home };
}

test("credentials: path rispetta TALOS_NO_GLOBAL_CONFIG", () => {
  const { env, home } = withHome();
  assert.equal(globalConfigPath(env), join(home, ".talos", "config.json"));
  assert.equal(globalConfigPath({ ...env, TALOS_NO_GLOBAL_CONFIG: "1" }), null);
});

test("credentials: salva e rilegge apiKey + baseUrl per provider", () => {
  const { env } = withHome();
  assert.equal(saveCredential(env, "anthropic", { apiKey: "sk-ant-123" }), true);
  assert.equal(saveCredential(env, "ollama", { baseUrl: "http://localhost:11434/v1" }), true);

  assert.deepEqual(getCredential(env, "anthropic"), { apiKey: "sk-ant-123" });
  assert.deepEqual(getCredential(env, "ollama"), { baseUrl: "http://localhost:11434/v1" });
  assert.equal(getCredential(env, "openai"), undefined);

  const store = loadCredentials(env);
  assert.equal(Object.keys(store).length, 2);
});

test("credentials: merge preserva i campi non toccati", () => {
  const { env } = withHome();
  saveCredential(env, "openrouter", { apiKey: "sk-or-1", baseUrl: "https://openrouter.ai/api/v1" });
  saveCredential(env, "openrouter", { apiKey: "sk-or-2" });
  assert.deepEqual(getCredential(env, "openrouter"), {
    apiKey: "sk-or-2",
    baseUrl: "https://openrouter.ai/api/v1",
  });
});

test("credentials: stringa vuota cancella il campo; credenziale vuota rimuove il provider", () => {
  const { env } = withHome();
  saveCredential(env, "xai", { apiKey: "sk-x", baseUrl: "https://api.x.ai/v1" });
  saveCredential(env, "xai", { baseUrl: "" });
  assert.deepEqual(getCredential(env, "xai"), { apiKey: "sk-x" });
  saveCredential(env, "xai", { apiKey: "" });
  assert.equal(getCredential(env, "xai"), undefined);
});

test("credentials: deleteCredential rimuove ed e' idempotente", () => {
  const { env } = withHome();
  saveCredential(env, "groq", { apiKey: "gsk-1" });
  assert.equal(deleteCredential(env, "groq"), true);
  assert.equal(getCredential(env, "groq"), undefined);
  assert.equal(deleteCredential(env, "groq"), true);
});

test("credentials: preserva le altre chiavi del config (model/ui)", () => {
  const { env } = withHome();
  saveGlobalSettings(env, { model: "anthropic/claude-sonnet-4-6", ui: { theme: "gobidgroup-dark" } });
  saveCredential(env, "anthropic", { apiKey: "sk-ant-xyz" });

  const path = globalConfigPath(env)!;
  const saved = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
  assert.equal(saved["model"], "anthropic/claude-sonnet-4-6");
  assert.equal((saved["ui"] as Record<string, unknown>)["theme"], "gobidgroup-dark");
  assert.deepEqual((saved["providers"] as Record<string, unknown>)["anthropic"], { apiKey: "sk-ant-xyz" });
});

test("credentials: disattivato non scrive nulla", () => {
  const { env } = withHome();
  assert.equal(saveCredential({ ...env, TALOS_NO_GLOBAL_CONFIG: "1" }, "anthropic", { apiKey: "x" }), false);
  assert.deepEqual(loadCredentials({ ...env, TALOS_NO_GLOBAL_CONFIG: "1" }), {});
});

test("applyStoredCredentials: popola TALOS_<ID>_API_KEY / _BASE_URL", () => {
  const { env } = withHome();
  saveCredential(env, "anthropic", { apiKey: "sk-ant-app" });
  saveCredential(env, "ollama", { baseUrl: "http://host:9999/v1" });

  const applied = applyStoredCredentials(env);
  assert.equal(applied["TALOS_ANTHROPIC_API_KEY"], "sk-ant-app");
  assert.equal(applied["TALOS_OLLAMA_BASE_URL"], "http://host:9999/v1");
});

test("applyStoredCredentials: le env var gia' presenti hanno precedenza", () => {
  const { env } = withHome();
  saveCredential(env, "anthropic", { apiKey: "sk-stored" });
  const applied = applyStoredCredentials({ ...env, TALOS_ANTHROPIC_API_KEY: "sk-env-wins" });
  assert.equal(applied["TALOS_ANTHROPIC_API_KEY"], "sk-env-wins");
});

test("applyStoredCredentials: normalizza id con caratteri non alfanumerici", () => {
  const { env } = withHome();
  saveCredential(env, "claude-code", { apiKey: "sk-cc" });
  const applied = applyStoredCredentials(env);
  assert.equal(applied["TALOS_CLAUDE_CODE_API_KEY"], "sk-cc");
});

function emptyStore() {
  return {} as const;
}

test("applyStoredCredentials: openrouter da ~/.talos/openrouter.json popola TALOS_OPENROUTER_API_KEY", () => {
  const { env } = withHome();
  const file = join(mkdtempSync(join(tmpdir(), "or-")), "openrouter.json");
  writeFileSync(file, JSON.stringify({ apiKey: "sk-or-fromdisk", source: "oauth", obtainedAt: 1 }));
  const applied = applyStoredCredentials({ ...env, TALOS_OPENROUTER_CREDS_FILE: file }, emptyStore());
  assert.equal(applied["TALOS_OPENROUTER_API_KEY"], "sk-or-fromdisk");
});

test("applyStoredCredentials: env OPENROUTER_API_KEY ha precedenza sul file", () => {
  const { env } = withHome();
  const file = join(mkdtempSync(join(tmpdir(), "or-")), "openrouter.json");
  writeFileSync(file, JSON.stringify({ apiKey: "sk-or-fromdisk", source: "manual", obtainedAt: 1 }));
  const applied = applyStoredCredentials(
    { ...env, OPENROUTER_API_KEY: "sk-or-fromenv", TALOS_OPENROUTER_CREDS_FILE: file },
    emptyStore(),
  );
  assert.equal(applied["TALOS_OPENROUTER_API_KEY"], undefined);
  assert.equal(applied["OPENROUTER_API_KEY"], "sk-or-fromenv");
});

test("applyStoredCredentials: scoped TALOS_OPENROUTER_API_KEY gia' presente non viene toccato", () => {
  const { env } = withHome();
  const file = join(mkdtempSync(join(tmpdir(), "or-")), "openrouter.json");
  writeFileSync(file, JSON.stringify({ apiKey: "sk-or-fromdisk", source: "manual", obtainedAt: 1 }));
  const applied = applyStoredCredentials(
    { ...env, TALOS_OPENROUTER_API_KEY: "sk-or-scoped", TALOS_OPENROUTER_CREDS_FILE: file },
    emptyStore(),
  );
  assert.equal(applied["TALOS_OPENROUTER_API_KEY"], "sk-or-scoped");
});

test("applyStoredCredentials: senza file openrouter non inventa chiavi", () => {
  const { env } = withHome();
  const file = join(mkdtempSync(join(tmpdir(), "or-")), "openrouter.json");
  writeFileSync(file, JSON.stringify({}));
  const applied = applyStoredCredentials({ ...env, TALOS_OPENROUTER_CREDS_FILE: file }, emptyStore());
  assert.equal(applied["TALOS_OPENROUTER_API_KEY"], undefined);
});

test("settings: saveGlobalSettings({providers}) fonde il blocco providers", () => {
  const { env } = withHome();
  saveGlobalSettings(env, { providers: { openai: { apiKey: "sk-1" } } });
  saveGlobalSettings(env, { providers: { groq: { apiKey: "gsk-1" } } });
  const store = loadCredentials(env);
  assert.deepEqual(store["openai"], { apiKey: "sk-1" });
  assert.deepEqual(store["groq"], { apiKey: "gsk-1" });
});

test("credentials: ignora JSON corrotto senza lanciare", () => {
  const { env } = withHome();
  const path = globalConfigPath(env)!;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, "{ non valido", "utf8");
  assert.deepEqual(loadCredentials(env), {});
});
