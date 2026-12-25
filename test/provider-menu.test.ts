import { test } from "node:test";
import assert from "node:assert/strict";
import {
  providerRows,
  actionsFor,
  rowStatusLabel,
  providerKeyHint,
} from "../src/tui/provider-menu.js";
import { defaultRegistry } from "../src/providers/registry.js";
import { scopedEnvName } from "../src/core/env-paths.js";

function baseEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  return { TALOS_NO_GLOBAL_CONFIG: "1", ...extra } as NodeJS.ProcessEnv;
}

test("scopedEnvName: normalizza id provider in env var", () => {
  assert.equal(scopedEnvName("openrouter", "API_KEY"), "TALOS_OPENROUTER_API_KEY");
  assert.equal(scopedEnvName("ant-ling", "BASE_URL"), "TALOS_ANT_LING_BASE_URL");
});

test("providerRows: segna configurato/attivo e ordina i configurati in cima", () => {
  const env = baseEnv({ OPENAI_API_KEY: "sk-test" });
  const registry = defaultRegistry(env, { detectOAuth: false });
  const rows = providerRows(env, registry, "openai/gpt-4o");
  const openai = rows.find((r) => r.id === "openai");
  assert.ok(openai);
  assert.equal(openai?.configured, true);
  assert.equal(openai?.active, true);
  assert.equal(openai?.source, "env");
  assert.equal(rows[0]?.id, "openai");
  const grok = rows.find((r) => r.id === "xai");
  assert.equal(grok?.configured, false);
  assert.equal(grok?.source, null);
  assert.equal(grok?.label, "Grok");
});

test("providerRows: Ollama (locale) e' sempre configurato e di tipo local", () => {
  const env = baseEnv();
  const registry = defaultRegistry(env, { detectOAuth: false });
  const ollama = providerRows(env, registry, "anthropic/x").find((r) => r.id === "ollama");
  assert.ok(ollama);
  assert.equal(ollama?.needsKey, false);
  assert.equal(ollama?.source, "local");
  assert.equal(ollama?.configured, true);
});

test("providerRows: Open source resta da configurare finche' manca endpoint", () => {
  const env = {} as NodeJS.ProcessEnv;
  const registry = defaultRegistry(env, { detectOAuth: false });
  const row = providerRows(env, registry, "anthropic/x").find((r) => r.id === "opensource");
  assert.ok(row);
  assert.equal(row?.configured, false);
  assert.equal(row?.source, null);
  assert.equal(rowStatusLabel(row!), "da configurare");
  assert.ok(actionsFor(env, row!).some((action) => action.action === "set-endpoint"));
});

test("rowStatusLabel: etichette coerenti con lo stato", () => {
  const env = baseEnv({ OPENAI_API_KEY: "sk-test" });
  const registry = defaultRegistry(env, { detectOAuth: false });
  const rows = providerRows(env, registry, "openai/gpt-4o");
  assert.equal(rowStatusLabel(rows.find((r) => r.id === "openai")!), "attivo");
  assert.equal(rowStatusLabel(rows.find((r) => r.id === "xai")!), "da configurare");
  assert.equal(rowStatusLabel(rows.find((r) => r.id === "ollama")!), "locale");
});

test("actionsFor: niente set-key sui locali, niente remove senza credenziale salvata", () => {
  const env = baseEnv();
  const registry = defaultRegistry(env, { detectOAuth: false });
  const rows = providerRows(env, registry, "anthropic/x");
  const ollama = rows.find((r) => r.id === "ollama")!;
  const ollamaActions = actionsFor(env, ollama).map((a) => a.action);
  assert.equal(ollamaActions.includes("set-key"), false);
  assert.equal(ollamaActions.includes("remove"), false);
  assert.equal(ollamaActions.includes("back"), true);

  const grok = rows.find((r) => r.id === "xai")!;
  const grokActions = actionsFor(env, grok).map((a) => a.action);
  assert.equal(grokActions.includes("set-key"), true);
  assert.equal(grokActions.includes("remove"), false);
});

test("actionsFor: OpenRouter offre anche l'OAuth", () => {
  const env = baseEnv();
  const registry = defaultRegistry(env, { detectOAuth: false });
  const or = providerRows(env, registry, "anthropic/x").find((r) => r.id === "openrouter")!;
  assert.equal(actionsFor(env, or).map((a) => a.action).includes("oauth"), true);
});

test("providerKeyHint: suggerimento specifico per provider noti", () => {
  const env = baseEnv();
  const registry = defaultRegistry(env, { detectOAuth: false });
  const or = providerRows(env, registry, "anthropic/x").find((r) => r.id === "openrouter")!;
  assert.match(providerKeyHint(or.spec), /openrouter\.ai/);
  const grok = providerRows(env, registry, "anthropic/x").find((r) => r.id === "xai")!;
  assert.match(providerKeyHint(grok.spec), /console\.x\.ai/);
});

test("/provider mostra gli abbonamenti Claude Code e ChatGPT con login e modello", () => {
  const providers = { get: (id: string) => id === "claude-code" ? { id, models: ["claude-opus-5-5"] } : undefined,
    resolve: () => null } as unknown as Parameters<typeof providerRows>[1];
  const rows = providerRows({ TALOS_NO_GLOBAL_CONFIG: "1" }, providers, "x");
  const claude = rows.find((row) => row.id === "claude-code");
  const chatgpt = rows.find((row) => row.id === "chatgpt");
  assert.equal(claude?.configured, true);
  assert.equal(chatgpt?.configured, false);
  assert.deepEqual(actionsFor({}, claude!).map((a) => a.action), ["login", "use-model", "back"]);
  assert.deepEqual(actionsFor({}, chatgpt!).map((a) => a.action), ["login", "back"]);
});
