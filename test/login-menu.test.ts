import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultRegistry } from "../src/providers/registry.js";
import { loginRows, loginStatusLabel } from "../src/tui/login-menu.js";

function fixture(): { env: NodeJS.ProcessEnv; claude: string; codex: string } {
  const home = mkdtempSync(join(tmpdir(), "talos-login-"));
  const claude = join(home, "claude");
  const codex = join(home, "codex");
  mkdirSync(claude, { recursive: true });
  mkdirSync(codex, { recursive: true });
  return {
    env: {
      TALOS_NO_GLOBAL_CONFIG: "1",
      CLAUDE_CONFIG_DIR: claude,
      CODEX_HOME: codex,
    } as NodeJS.ProcessEnv,
    claude,
    codex,
  };
}

test("loginRows: distingue accessi assenti, collegati e scaduti", () => {
  const box = fixture();
  writeFileSync(join(box.claude, ".credentials.json"), JSON.stringify({
    claudeAiOauth: { accessToken: "claude-token", refreshToken: "refresh", expiresAt: 10_000 },
  }));
  const jwt = [
    "header",
    Buffer.from(JSON.stringify({ exp: 4_000_000_000 }), "utf8").toString("base64url"),
    "signature",
  ].join(".");
  writeFileSync(join(box.codex, "auth.json"), JSON.stringify({
    tokens: { access_token: jwt, refresh_token: "refresh", account_id: "acct" },
    last_refresh: "2026-07-24T10:00:00.000Z",
  }));
  const registry = defaultRegistry(box.env);
  const rows = loginRows(box.env, registry, 20_000);
  const claude = rows.find((row) => row.id === "claude-code")!;
  const codex = rows.find((row) => row.id === "chatgpt")!;
  assert.equal(claude.configured, true);
  assert.equal(claude.needsRefresh, true);
  assert.equal(loginStatusLabel(claude), "da rinnovare");
  assert.equal(codex.configured, true);
  assert.equal(codex.needsRefresh, false);
  assert.equal(loginStatusLabel(codex), "collegato");
});

test("loginRows: OpenRouter riflette il registro senza esporre credenziali", () => {
  const box = fixture();
  const registry = defaultRegistry({ ...box.env, OPENROUTER_API_KEY: "sk-or-test" });
  const row = loginRows(box.env, registry).find((item) => item.id === "openrouter")!;
  assert.equal(row.configured, true);
  assert.equal(JSON.stringify(row).includes("sk-or-test"), false);
});
