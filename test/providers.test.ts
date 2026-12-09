import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultRegistry, parseModelId, providerEnvKeys, resolveStartupModel } from "../src/providers/registry.js";
import { readClaudeCreds, readCodexCreds, isExpired, jwtExpiresAt, writeCodexCreds } from "../src/providers/oauth-store.js";

const providerTestConfigDir = mkdtempSync(join(tmpdir(), "talos-provider-fixtures-"));
function reg(env: Record<string, string>) {
  return defaultRegistry({ TALOS_CONFIG_DIR: providerTestConfigDir, ...env }, { detectOAuth: false });
}

test("defaultRegistry: include i provider con chiave e quelli locali", () => {
  const r = reg({ ANTHROPIC_API_KEY: "a", OPENAI_API_KEY: "b" });
  const ids = r.list().map((p) => p.id).sort();
  assert.deepEqual(ids, ["anthropic", "lmstudio", "ollama", "openai"]);
});

test("defaultRegistry: senza chiavi restano i provider locali", () => {
  const r = reg({});
  assert.deepEqual(r.list().map((p) => p.id), ["lmstudio", "ollama"]);
});

test("defaultRegistry: runtime open source e' opt-in e accetta qualsiasi model id", () => {
  assert.equal(reg({}).get("opensource"), undefined);
  const r = reg({ TALOS_OPENSOURCE_BASE_URL: "http://127.0.0.1:8000/v1" });
  assert.ok(r.get("opensource"));
  const resolved = r.resolve("opensource/Qwen/Qwen3-Coder-30B");
  assert.equal(resolved?.provider.id, "opensource");
  assert.equal(resolved?.modelId, "Qwen/Qwen3-Coder-30B");
});

test("resolve: sintassi provider/modello", () => {
  const r = reg({ ANTHROPIC_API_KEY: "a", OPENAI_API_KEY: "b" });
  const a = r.resolve("anthropic/claude-opus-4-8");
  assert.equal(a?.provider.id, "anthropic");
  assert.equal(a?.modelId, "claude-opus-4-8");
  const o = r.resolve("openai/gpt-4o");
  assert.equal(o?.provider.id, "openai");
  assert.equal(o?.modelId, "gpt-4o");
});

test("resolve: openrouter conserva lo slash nel modelId", () => {
  const r = reg({ OPENROUTER_API_KEY: "c" });
  const res = r.resolve("openrouter/anthropic/claude-sonnet-4-6");
  assert.equal(res?.provider.id, "openrouter");
  assert.equal(res?.modelId, "anthropic/claude-sonnet-4-6");
});

test("defaultRegistry: registra openrouter da creds su disco senza env", () => {
  const dir = mkdtempSync(join(tmpdir(), "or-"));
  const credsFile = join(dir, "openrouter.json");
  writeFileSync(credsFile, JSON.stringify({ apiKey: "sk-or-fromdisk", source: "oauth", obtainedAt: 1 }));
  const r = reg({ TALOS_OPENROUTER_CREDS_FILE: credsFile });
  const ids = r.list().map((p) => p.id);
  assert.ok(ids.includes("openrouter"), "il provider openrouter deve essere registrato dalle creds su disco");
  const res = r.resolve("openrouter/z-ai/glm-5.2");
  assert.equal(res?.provider.id, "openrouter");
  assert.equal(res?.modelId, "z-ai/glm-5.2");
});

test("defaultRegistry: senza env ne' creds openrouter NON registrato", () => {
  const dir = mkdtempSync(join(tmpdir(), "or-"));
  const credsFile = join(dir, "openrouter.json");
  const r = reg({ TALOS_OPENROUTER_CREDS_FILE: credsFile });
  assert.ok(!r.list().map((p) => p.id).includes("openrouter"));
});

test("resolve: modello noto nudo trova il provider", () => {
  const r = reg({ ANTHROPIC_API_KEY: "a" });
  const res = r.resolve("claude-sonnet-4-6");
  assert.equal(res?.provider.id, "anthropic");
  assert.equal(res?.modelId, "claude-sonnet-4-6");
});

test("resolve: modello/provider sconosciuto -> null", () => {
  const r = reg({ ANTHROPIC_API_KEY: "a" });
  assert.equal(r.resolve("inesistente/x"), null);
  assert.equal(r.resolve("modello-mai-visto"), null);
});

test("resolve: provider non configurato -> null (chiave assente)", () => {
  const r = reg({ ANTHROPIC_API_KEY: "a" });
  assert.equal(r.resolve("openai/gpt-4o"), null);
});


test("readClaudeCreds: legge claudeAiOauth dal file (path via CLAUDE_CONFIG_DIR)", () => {
  const dir = mkdtempSync(join(tmpdir(), "claude-"));
  writeFileSync(
    join(dir, ".credentials.json"),
    JSON.stringify({ claudeAiOauth: { accessToken: "at", refreshToken: "rt", expiresAt: 111 } }),
  );
  const c = readClaudeCreds({ CLAUDE_CONFIG_DIR: dir } as unknown as NodeJS.ProcessEnv);
  assert.equal(c?.accessToken, "at");
  assert.equal(c?.refreshToken, "rt");
  assert.equal(c?.expiresAt, 111);
});

test("readClaudeCreds: token diretto da env ha priorita'", () => {
  const c = readClaudeCreds({ CLAUDE_CODE_OAUTH_TOKEN: "direct" } as unknown as NodeJS.ProcessEnv);
  assert.equal(c?.accessToken, "direct");
});

test("readClaudeCreds: toglie spazi e a capo incollati dentro il token", () => {
  const c = readClaudeCreds({ CLAUDE_CODE_OAUTH_TOKEN: " sk-ant-oat01-abc\ndef \r\nghi\n" } as unknown as NodeJS.ProcessEnv);
  assert.equal(c?.accessToken, "sk-ant-oat01-abcdefghi");
});

test("readCodexCreds: legge tokens.access_token e account_id", () => {
  const dir = mkdtempSync(join(tmpdir(), "codex-"));
  writeFileSync(
    join(dir, "auth.json"),
    JSON.stringify({ tokens: { access_token: "x", refresh_token: "y", account_id: "acc1" } }),
  );
  const c = readCodexCreds({ CODEX_HOME: dir } as unknown as NodeJS.ProcessEnv);
  assert.equal(c?.accessToken, "x");
  assert.equal(c?.accountId, "acc1");
});

test("readCodexCreds: auth_mode distingue ChatGPT dall API key anche con token legacy", () => {
  const chatgptDir = mkdtempSync(join(tmpdir(), "codex-chatgpt-"));
  writeFileSync(join(chatgptDir, "auth.json"), JSON.stringify({
    auth_mode: "chatgpt",
    OPENAI_API_KEY: null,
    tokens: { access_token: "subscription-token", account_id: "account" },
  }));
  assert.equal(readCodexCreds({ CODEX_HOME: chatgptDir } as unknown as NodeJS.ProcessEnv)?.accessToken, "subscription-token");

  const apiDir = mkdtempSync(join(tmpdir(), "codex-api-"));
  writeFileSync(join(apiDir, "auth.json"), JSON.stringify({
    auth_mode: "apiKey",
    OPENAI_API_KEY: "sk-platform",
    tokens: { access_token: "stale-subscription-token", account_id: "old-account" },
  }));
  assert.equal(readCodexCreds({ CODEX_HOME: apiDir } as unknown as NodeJS.ProcessEnv), null);
});

test("providerEnvKeys: legge un pool JSON, elimina duplicati e tiene la primaria", () => {
  const env = {
    TALOS_OPENROUTER_API_KEY: "prima",
    TALOS_OPENROUTER_API_KEYS: JSON.stringify(["prima", "seconda", "terza", "seconda"]),
  } as NodeJS.ProcessEnv;
  assert.deepEqual(providerEnvKeys(env, "openrouter"), ["prima", "seconda", "terza"]);
});

test("defaultRegistry: TALOS_NO_GLOBAL_CONFIG ignora anche le credenziali OpenRouter su disco", () => {
  const dir = mkdtempSync(join(tmpdir(), "or-private-"));
  const credsFile = join(dir, "openrouter.json");
  writeFileSync(credsFile, JSON.stringify({ apiKey: "sk-or-fromdisk", source: "oauth", obtainedAt: 1 }));
  const r = reg({ TALOS_OPENROUTER_CREDS_FILE: credsFile, TALOS_NO_GLOBAL_CONFIG: "1" });
  assert.equal(r.get("openrouter"), undefined);
});

test("readCodexCreds: usa exp del JWT e non last_refresh come scadenza", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-codex-"));
  const payload = Buffer.from(JSON.stringify({ exp: 2_000_000_000 }), "utf8").toString("base64url");
  writeFileSync(join(dir, "auth.json"), JSON.stringify({
    tokens: { access_token: `header.${payload}.signature`, refresh_token: "rt", account_id: "acct" },
    last_refresh: "2026-07-24T10:00:00.000Z",
  }));
  const creds = readCodexCreds({ CODEX_HOME: dir } as unknown as NodeJS.ProcessEnv);
  assert.equal(creds?.expiresAt, 2_000_000_000_000);
});

test("jwtExpiresAt: input non JWT fallisce in modo morbido", () => {
  assert.equal(jwtExpiresAt("token-opaco"), 0);
  assert.equal(jwtExpiresAt("a.@@@.b"), 0);
});

test("writeCodexCreds: last_refresh resta una data e expires_at conserva la scadenza", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-codex-write-"));
  writeCodexCreds({ CODEX_HOME: dir } as unknown as NodeJS.ProcessEnv, {
    accessToken: "access",
    refreshToken: "refresh",
    expiresAt: 2_000_000_000_000,
    accountId: "acct",
  });
  const json = JSON.parse(readFileSync(join(dir, "auth.json"), "utf8")) as Record<string, unknown>;
  assert.equal(typeof json["last_refresh"], "string");
  assert.equal(Number.isNaN(Date.parse(String(json["last_refresh"]))), false);
  assert.equal(json["expires_at"], 2_000_000_000_000);
  assert.equal(json["auth_mode"], "chatgpt");
});

test("defaultRegistry: con creds OAuth registra claude-code e chatgpt", () => {
  const cdir = mkdtempSync(join(tmpdir(), "claude-"));
  writeFileSync(join(cdir, ".credentials.json"), JSON.stringify({ claudeAiOauth: { accessToken: "at" } }));
  const xdir = mkdtempSync(join(tmpdir(), "codex-"));
  writeFileSync(join(xdir, "auth.json"), JSON.stringify({ tokens: { access_token: "x", account_id: "a" } }));
  const r = defaultRegistry(
    { CLAUDE_CONFIG_DIR: cdir, CODEX_HOME: xdir } as unknown as NodeJS.ProcessEnv,
    { detectOAuth: true },
  );
  const ids = r.list().map((p) => p.id);
  assert.ok(ids.includes("claude-code"));
  assert.ok(ids.includes("chatgpt"));
  const res = r.resolve("claude-code/claude-opus-5");
  assert.equal(res?.provider.id, "claude-code");
  assert.equal(res?.modelId, "claude-opus-5");
  assert.ok(r.get("claude-code")?.models.includes("claude-fable-5"));
  assert.ok(r.get("claude-code")?.models.includes("claude-sonnet-5"));
  assert.ok(r.get("chatgpt")?.models.includes("gpt-5.6-sol"));
  assert.ok(r.get("chatgpt")?.models.includes("gpt-5.6-terra"));
  assert.ok(r.get("chatgpt")?.models.includes("gpt-5.6-luna"));
});

test("isExpired: expiresAt 0 = sconosciuto -> mai scaduto", () => {
  assert.equal(isExpired({ accessToken: "a", refreshToken: "", expiresAt: 0 }, 1_000_000), false);
  assert.equal(isExpired({ accessToken: "a", refreshToken: "r", expiresAt: 100 }, 1_000_000), true);
});


test("parseModelId: nudo -> solo model, niente provider/vendor/modelId", () => {
  const p = parseModelId("claude-sonnet-4-6");
  assert.equal(p.provider, undefined);
  assert.equal(p.vendor, undefined);
  assert.equal(p.model, "claude-sonnet-4-6");
  assert.equal(p.modelId, undefined);
});

test("parseModelId: due segmenti -> provider + model, niente vendor", () => {
  const p = parseModelId("openai/gpt-4o");
  assert.equal(p.provider, "openai");
  assert.equal(p.vendor, undefined);
  assert.equal(p.model, "gpt-4o");
  assert.equal(p.modelId, "gpt-4o");
});

test("parseModelId: tre segmenti -> provider + vendor + model", () => {
  const p = parseModelId("openrouter/z-ai/glm-5.2");
  assert.equal(p.provider, "openrouter");
  assert.equal(p.vendor, "z-ai");
  assert.equal(p.model, "glm-5.2");
  assert.equal(p.modelId, "z-ai/glm-5.2");
});

test("parseModelId: tre segmenti (anthropic via openrouter)", () => {
  const p = parseModelId("openrouter/anthropic/claude-sonnet-4-6");
  assert.equal(p.provider, "openrouter");
  assert.equal(p.vendor, "anthropic");
  assert.equal(p.model, "claude-sonnet-4-6");
  assert.equal(p.modelId, "anthropic/claude-sonnet-4-6");
});

test("parseModelId: robusto a slash spuri e spazi", () => {
  const p = parseModelId("  openrouter//z-ai/glm-5.2/  ");
  assert.equal(p.provider, "openrouter");
  assert.equal(p.vendor, "z-ai");
  assert.equal(p.model, "glm-5.2");
  assert.equal(p.modelId, "z-ai/glm-5.2");
  assert.equal(parseModelId("").model, "");
});

test("resolve: model ID a tre segmenti su openrouter conserva vendor+model", () => {
  const r = reg({ OPENROUTER_API_KEY: "c" });
  const res = r.resolve("openrouter/z-ai/glm-5.2");
  assert.equal(res?.provider.id, "openrouter");
  assert.equal(res?.modelId, "z-ai/glm-5.2");
});

test("resolve: i due segmenti restano invariati dopo il parsing a tre segmenti", () => {
  const r = reg({ ANTHROPIC_API_KEY: "a", OPENAI_API_KEY: "b" });
  assert.equal(r.resolve("anthropic/claude-opus-4-8")?.modelId, "claude-opus-4-8");
  assert.equal(r.resolve("openai/gpt-4o")?.modelId, "gpt-4o");
});


test("firstAvailableModel: priorita' anthropic su openai", () => {
  const r = reg({ ANTHROPIC_API_KEY: "a", OPENAI_API_KEY: "b" });
  const m = r.firstAvailableModel();
  assert.ok(m?.startsWith("anthropic/"), `atteso anthropic/*, avuto ${m}`);
});

test("firstAvailableModel: solo openrouter -> ripiega su openrouter", () => {
  const r = reg({ OPENROUTER_API_KEY: "c" });
  const m = r.firstAvailableModel();
  assert.ok(m?.startsWith("openrouter/"), `atteso openrouter/*, avuto ${m}`);
});

test("resolveStartupModel: desiderato risolvibile resta invariato", () => {
  const r = reg({ ANTHROPIC_API_KEY: "a", OPENAI_API_KEY: "b" });
  const s = resolveStartupModel(r, "openai/gpt-4o");
  assert.equal(s.model, "openai/gpt-4o");
  assert.equal(s.fellBack, false);
});

test("resolveStartupModel: default anthropic NON vince su provider unico (openai)", () => {
  const r = reg({ OPENAI_API_KEY: "b" });
  const s = resolveStartupModel(r, "anthropic/claude-sonnet-4-6");
  assert.equal(s.fellBack, true);
  assert.ok(s.model.startsWith("openai/"), `atteso openai/*, avuto ${s.model}`);
  assert.ok(r.resolve(s.model));
});

test("resolveStartupModel: nessun provider cloud -> tiene il desiderato (ollama c'e' sempre)", () => {
  const r = reg({});
  const s = resolveStartupModel(r, "anthropic/claude-sonnet-4-6");
  assert.equal(s.fellBack, true);
  assert.ok(s.model.startsWith("ollama/"), `atteso ollama/*, avuto ${s.model}`);
});

test("resolveStartupModel: l'intento salvato torna valido quando il provider compare", () => {
  const noKey = reg({ OPENAI_API_KEY: "b" });
  const preferred = "anthropic/claude-opus-4-8";
  assert.equal(resolveStartupModel(noKey, preferred).fellBack, true);

  const withKey = reg({ OPENAI_API_KEY: "b", ANTHROPIC_API_KEY: "a" });
  const s2 = resolveStartupModel(withKey, preferred);
  assert.equal(s2.model, preferred);
  assert.equal(s2.fellBack, false);
});
