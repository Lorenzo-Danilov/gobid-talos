import { test } from "node:test";
import assert from "node:assert/strict";
import { authenticationRecovery, authRecoveryNotice, authRecoveryOptions } from "../src/tui/auth-recovery.js";
import { liveOAuthCredentials } from "../src/providers/live-oauth-credentials.js";
import type { OAuthCreds } from "../src/providers/oauth-store.js";

test("authentication errors have provider-specific recovery without exposing raw error details", () => {
  for (const [provider, command] of [["claude-code", "claude auth login"], ["chatgpt", "codex login"], ["gemini-cli", "gemini"]]) {
    const recovery = authenticationRecovery(provider, "HTTP 401 Unauthorized: SECRET_FIXTURE");
    assert.ok(recovery); assert.equal(recovery.command?.join(" "), command);
    assert.deepEqual(authRecoveryOptions(recovery).map(option => option.value), ["login", "reload", "providers"]);
    assert.doesNotMatch(authRecoveryNotice(recovery), /SECRET_FIXTURE/);
  }
  assert.ok(authenticationRecovery("claude-code", "Token Claude Code non valido o scaduto."));
  assert.ok(authenticationRecovery("openai", 'HTTP 401 invalid_api_key'));
  assert.deepEqual(authRecoveryOptions(authenticationRecovery("openai", 'HTTP 401')!).map(option => option.value), ["reload", "providers"]);
  for (const message of ["HTTP 429 quota exhausted", "HTTP 403 insufficient permissions", "ECONNRESET", "context too long"]) {
    assert.equal(authenticationRecovery("claude-code", message), undefined);
  }
});

test("external login changes are observed once, while unchanged stores never roll back an in-memory refresh", () => {
  let stored: OAuthCreds | null = { accessToken: "old", refreshToken: "old-refresh", expiresAt: 1 };
  const reader = liveOAuthCredentials(() => stored);
  assert.equal(reader.changed(), undefined);
  stored = { accessToken: "new", refreshToken: "new-refresh", expiresAt: 5000 };
  assert.equal(reader.changed()?.accessToken, "new");
  assert.equal(reader.changed(), undefined);
  stored = { ...stored, accountId: "other" };
  assert.equal(reader.changed()?.accountId, "other");
  stored = { ...stored, accessToken: "refreshed" }; reader.acknowledge();
  assert.equal(reader.changed(), undefined);
  stored = null; assert.equal(reader.changed(), null);
});
