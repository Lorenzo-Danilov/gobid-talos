import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AnthropicOAuthProvider } from "../src/providers/anthropic-oauth.js";
import { OpenAIOAuthProvider } from "../src/providers/openai-oauth.js";
import { writeClaudeCreds, writeCodexCreds } from "../src/providers/oauth-store.js";

test("running OAuth providers pick up official CLI login without restarting or exposing tokens", async t => {
  const root = mkdtempSync(join(tmpdir(), "talos-live-oauth-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = { CLAUDE_CONFIG_DIR: join(root, "claude"), CODEX_HOME: join(root, "codex"), CLAUDE_CODE_OAUTH_TOKEN: "" };
  mkdirSync(env.CLAUDE_CONFIG_DIR); mkdirSync(env.CODEX_HOME);
  const old = { accessToken: "fixture-old", refreshToken: "", expiresAt: 0 };
  const fresh = { ...old, accessToken: "fixture-fresh", accountId: "fresh-account" };
  writeClaudeCreds(env, old); writeCodexCreds(env, old);
  const providers = [new AnthropicOAuthProvider(old, env), new OpenAIOAuthProvider(old, env)];
  writeClaudeCreds(env, fresh); writeCodexCreds(env, fresh);
  const original = globalThis.fetch;
  const headers: Headers[] = [];
  globalThis.fetch = (async (url, init) => {
    headers.push(new Headers(init?.headers));
    const event = String(url).includes("anthropic")
      ? 'data: {"type":"message_delta","delta":{"stop_reason":"end_turn"}}\n\n'
      : 'data: {"type":"response.completed","response":{"status":"completed"}}\n\n';
    return new Response(event, { headers: { "content-type": "text/event-stream" } });
  }) as typeof fetch;
  try {
    for (const provider of providers) await provider.complete({ model: "test", system: "", messages: [], tools: [], maxTokens: 32, signal: new AbortController().signal });
    assert.equal(headers.length, 2);
    for (const header of headers) assert.equal(header.get("authorization"), "Bearer fixture-fresh");
    assert.equal(headers[1]!.get("chatgpt-account-id"), "fresh-account");
  } finally { globalThis.fetch = original; }
});
