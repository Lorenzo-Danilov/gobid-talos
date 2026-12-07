import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, writeFileSync, existsSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { spawn } from "node:child_process";
import { McpAuthRequired, McpOAuth, secureOAuthUrl, type McpOAuthUi } from "../src/mcp/oauth.js";
import { credentialKey, mcpAuthStatus, readMcpCredential, writeMcpCredential } from "../src/mcp/auth-store.js";
import { normalizeMcpConfig, configuredMcpServers, setMcpServer, type McpConnectionConfig } from "../src/mcp/config.js";
import { McpClient } from "../src/mcp/client.js";
import { McpRuntime } from "../src/mcp/runtime.js";
import { mcpHeadersHelper } from "../src/mcp/credentials-command.js";
import { sshAskpass } from "../src/mcp/ssh-auth.js";
import { ToolRegistry } from "../src/tools/registry.js";

const setup = () => { const root = mkdtempSync(join(tmpdir(), "talos-auth-test-")); return { root, env: { ...process.env, TALOS_CONFIG_DIR: root }, config: { type: "http", url: "https://mcp.example/mcp" } as McpConnectionConfig }; };
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const params = (init?: RequestInit) => new URLSearchParams(String(init?.body));
function stubFetch(t: { after(fn: () => void): void }, fn: (url: string, init?: RequestInit) => Promise<Response> | Response) {
  const original = globalThis.fetch; t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = ((url: unknown, init?: RequestInit) => Promise.resolve(fn(String(url), init))) as typeof fetch;
}
const token = { access_token: "access-private", refresh_token: "refresh-private", token_type: "Bearer", expires_in: 3600 };
function pastedUi(check?: (url: URL) => void): McpOAuthUi { return {
  confirm: async () => true, authorize: async raw => { const url = new URL(raw); check?.(url);
    const callback = new URL(url.searchParams.get("redirect_uri")!); callback.searchParams.set("code", "fixture-code"); callback.searchParams.set("state", url.searchParams.get("state")!); return callback.href; },
}; }
test("OAuth discovery, DCR, S256 PKCE, resource binding and private token storage", async t => {
  const { env, config, root } = setup(); let challenge = "", exchanged = false, registeredRedirect = "";
  stubFetch(t, (url, init) => {
    if (url === "https://mcp.example/.well-known/oauth-protected-resource/mcp") return response({ resource: config.url, authorization_servers: ["https://auth.example/tenant"], scopes_supported: ["files:read"] });
    if (url === "https://auth.example/.well-known/oauth-authorization-server/tenant") return response({ issuer: "https://auth.example/tenant", authorization_endpoint: "https://auth.example/authorize", token_endpoint: "https://auth.example/token", registration_endpoint: "https://auth.example/register", revocation_endpoint: "https://auth.example/revoke", code_challenge_methods_supported: ["S256"] });
    if (url.endsWith("/register")) { const body = JSON.parse(String(init?.body)); registeredRedirect = body.redirect_uris[0]; assert.equal(body.token_endpoint_auth_method, "none"); return response({ client_id: "dynamic-client" }); }
    if (url.endsWith("/token")) {
      const body = params(init); assert.equal(body.get("grant_type"), "authorization_code"); assert.equal(body.get("resource"), config.url); assert.equal(body.get("redirect_uri"), registeredRedirect);
      assert.equal(createHash("sha256").update(body.get("code_verifier")!).digest("base64url"), challenge); exchanged = true; return response(token);
    }
    assert.fail(`Unexpected URL ${url}`);
  });
  const auth = new McpOAuth("example", config, env);
  await auth.login(pastedUi(url => { challenge = url.searchParams.get("code_challenge")!; assert.equal(url.searchParams.get("scope"), "files:read"); assert.equal(url.searchParams.get("resource"), config.url); assert.equal(url.searchParams.get("code_challenge_method"), "S256"); }), new AbortController().signal);
  assert.ok(exchanged); assert.equal(mcpAuthStatus(env, "example", config), "signed-in"); assert.equal(await auth.accessToken(), token.access_token);
  assert.equal(statSync(join(root, "mcp-credentials.json")).mode & 0o777, 0o600);
  assert.equal(existsSync(join(root, "mcp.json")), false);
  assert.equal(await new McpOAuth("different-name", config, env).accessToken(), undefined);
  assert.equal(await new McpOAuth("example", { ...config, url: "https://other.example/mcp" }, env).accessToken(), undefined);
});

test("OAuth rejects forged callback state and issuer changes without saving tokens", async t => {
  const { env, config } = setup(); let exchanges = 0;
  stubFetch(t, (url) => {
    if (url.includes("oauth-protected-resource")) return response({ resource: config.url, authorization_servers: ["https://auth.example"] });
    if (url.includes("well-known")) return response({ issuer: "https://auth.example", authorization_endpoint: "https://auth.example/authorize", token_endpoint: "https://auth.example/token" });
    exchanges++; return response(token);
  });
  const configured = { ...config, oauth: { clientId: "registered" } };
  await assert.rejects(new McpOAuth("example", configured, env).login({ confirm: async () => true, authorize: async url => {
    const callback = new URL(new URL(url).searchParams.get("redirect_uri")!); callback.searchParams.set("code", "forged"); callback.searchParams.set("state", "wrong"); return callback.href;
  } }, new AbortController().signal), /state/);
  assert.equal(exchanges, 0); assert.equal(mcpAuthStatus(env, "example", configured), "none");
  assert.throws(() => secureOAuthUrl("http://auth.example/token"), /HTTPS/);
  assert.throws(() => secureOAuthUrl("https://user:secret@auth.example/token"), /HTTPS/);
  assert.equal(secureOAuthUrl("http://127.0.0.1:3000/token").hostname, "127.0.0.1");
});

test("OAuth automatic browser callback validates state and exchanges a code", async t => {
  const { env, config } = setup(); const nativeFetch = globalThis.fetch;
  stubFetch(t, (url, init) => {
    if (url.startsWith("http://127.0.0.1:")) return nativeFetch(url, init);
    if (url.includes("oauth-protected-resource")) return response({ authorization_servers: ["https://auth.example"] });
    if (url.includes("well-known")) return response({ issuer: "https://auth.example", authorization_endpoint: "https://auth.example/authorize", token_endpoint: "https://auth.example/token" });
    return response(token);
  });
  await new McpOAuth("auto", { ...config, oauth: { clientId: "registered" } }, env).login({ confirm: async () => true, authorize: async (raw, redirect, callback) => {
    const url = new URL(redirect.replace("localhost", "127.0.0.1")); url.searchParams.set("state", new URL(raw).searchParams.get("state")!); url.searchParams.set("code", "valid");
    const result = await nativeFetch(url); assert.equal(result.status, 200); await result.body?.cancel(); return callback;
  } }, new AbortController().signal);
});

test("stored confidential OAuth client, metadata override and pinned scopes survive configuration", async t => {
  const { env, config } = setup(); const configured = normalizeMcpConfig({ ...config, oauth: { clientId: "corporate", scopes: "read", authServerMetadataUrl: "https://identity.example/meta" } });
  setMcpServer(env, "corp", configured); assert.deepEqual(configuredMcpServers(env)["corp"]?.oauth, JSON.parse(JSON.stringify(configured.oauth)));
  const auth = new McpOAuth("corp", configured, env); auth.setClientSecret("client-secret-private");
  stubFetch(t, (url, init) => {
    if (url.endsWith("/meta")) return response({ issuer: "https://identity.example", authorization_endpoint: "https://identity.example/authorize", token_endpoint: "https://identity.example/token", token_endpoint_auth_methods_supported: ["client_secret_basic"], scopes_supported: ["read", "write"] });
    assert.equal(new Headers(init?.headers).get("Authorization"), `Basic ${Buffer.from("corporate:client-secret-private").toString("base64")}`); return response(token);
  });
  await auth.login(pastedUi(url => assert.equal(url.searchParams.get("scope"), "read")), new AbortController().signal);
  assert.doesNotMatch(readFileSync(join(env.TALOS_CONFIG_DIR, "mcp.json"), "utf8"), /client-secret-private|access-private|refresh-private/);
});

test("expired tokens refresh once across concurrent calls and rotate refresh tokens", async t => {
  const { env, config } = setup(), key = credentialKey("refresh", config); let refreshes = 0;
  writeMcpCredential(env, key, { resource: config.url!, issuer: "https://auth.example", clientId: "public", redirectUri: "http://localhost:12345/callback", tokenEndpoint: "https://auth.example/token", accessToken: "expired", refreshToken: "old-refresh", expiresAt: 1 });
  stubFetch(t, async (_url, init) => { refreshes++; assert.equal(params(init).get("refresh_token"), "old-refresh"); await new Promise(resolve => setImmediate(resolve)); return response(token); });
  const auth = new McpOAuth("refresh", config, env);
  assert.deepEqual(await Promise.all([auth.accessToken(), auth.accessToken()]), [token.access_token, token.access_token]); assert.equal(refreshes, 1);
  assert.equal(readMcpCredential(env, key)?.refreshToken, token.refresh_token);
});

test("a refresh already in flight cannot resurrect credentials after logout", async t => {
  const { env, config } = setup(), auth = new McpOAuth("race", config, env);
  writeMcpCredential(env, auth.key, { resource: config.url!, issuer: "https://auth.example", clientId: "public", redirectUri: "", tokenEndpoint: "https://auth.example/token", refreshToken: "old", expiresAt: 1 });
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  stubFetch(t, async () => { await waiting; return response(token); });
  const pending = auth.accessToken(); await auth.logout(); release();
  await assert.rejects(pending, McpAuthRequired); assert.equal(readMcpCredential(env, auth.key), undefined);
});

test("401 refresh retries once and does not resend stale access tokens", async t => {
  const { root, env, config } = setup(), key = credentialKey("http-refresh", config); const received: string[] = [];
  writeMcpCredential(env, key, { resource: config.url!, issuer: "https://auth.example", clientId: "public", redirectUri: "", tokenEndpoint: "https://auth.example/token", accessToken: "old-access", refreshToken: "old-refresh", expiresAt: Date.now() + 3600000 });
  stubFetch(t, (url, init) => {
    if (url.endsWith("/token")) return response(token);
    const auth = new Headers(init?.headers).get("Authorization")!; received.push(auth);
    if (auth === "Bearer old-access") return new Response(null, { status: 401 });
    const message = JSON.parse(String(init?.body)); return message.id === undefined ? new Response(null, { status: 202 }) : response({ jsonrpc: "2.0", id: message.id, result: { protocolVersion: "2025-06-18", capabilities: {} } });
  });
  const client = new McpClient(config, env, root, "http-refresh");
  try { await client.connect(); assert.deepEqual(received, ["Bearer old-access", "Bearer access-private", "Bearer access-private"]); } finally { client.close(); }
});

test("HTTP 401 enters authentication state; a rejected explicit API key never starts OAuth", async t => {
  const { root, env, config } = setup(), registry = new ToolRegistry();
  stubFetch(t, () => new Response(null, { status: 401, headers: { "www-authenticate": 'Bearer resource_metadata="https://mcp.example/meta", scope="read"' } }));
  const runtime = new McpRuntime(registry, env, root, () => ({ private: config }));
  await runtime.reload(); assert.match(runtime.errors.get("private")!, /Autenticazione richiesta/); assert.match(runtime.authRequired.get("private")!, /resource_metadata/);
  const client = new McpClient({ ...config, headers: { Authorization: "Bearer wrong" } }, env, root);
  await assert.rejects(client.connect(), error => error instanceof Error && !(error instanceof McpAuthRequired) && /rifiutate/.test(error.message));
  runtime.close();
});

test("logout removes local secrets even when remote revocation fails", async t => {
  const { env, config } = setup(), auth = new McpOAuth("logout", config, env);
  writeMcpCredential(env, auth.key, { resource: config.url!, issuer: "https://auth.example", clientId: "public", redirectUri: "", tokenEndpoint: "https://auth.example/token", revocationEndpoint: "https://auth.example/revoke", ...{ accessToken: token.access_token, refreshToken: token.refresh_token } });
  stubFetch(t, (_url, init) => { assert.equal(params(init).get("token"), token.refresh_token); return new Response(null, { status: 500 }); });
  await assert.rejects(auth.logout(), /revoca remota/); assert.equal(readMcpCredential(env, auth.key), undefined);
});

test("headersHelper is private, validates output and rotates credentials on a rejected request", async t => {
  const { root, env, config } = setup(), file = join(root, "headers.sh"), counter = join(root, "counter");
  writeFileSync(file, `#!/bin/sh\nif [ -f '${counter}' ]; then printf '%s' '{"Authorization":"Bearer fresh"}'; else touch '${counter}'; printf '%s' '{"Authorization":"Bearer expired"}'; fi\n`, { mode: 0o700 });
  const received: string[] = [];
  stubFetch(t, (_url, init) => {
    const auth = new Headers(init?.headers).get("Authorization")!; received.push(auth);
    if (auth === "Bearer expired") return new Response(null, { status: 401 });
    const message = JSON.parse(String(init?.body));
    return message.id === undefined ? new Response(null, { status: 202 }) : response({ jsonrpc: "2.0", id: message.id, result: { protocolVersion: "2025-06-18", capabilities: {} } });
  });
  const client = new McpClient({ ...config, headers: { authorization: "Bearer static" }, headersHelper: file }, env, root);
  try { await client.connect(); assert.deepEqual(received, ["Bearer expired", "Bearer fresh", "Bearer fresh"]); } finally { client.close(); }
  await assert.rejects(mcpHeadersHelper("printf 'invalid-secret-output'", env, root), error => error instanceof Error && !error.message.includes("invalid-secret-output"));
});

test("OpenSSH askpass keeps passwords on a separate private channel and removes its helper", async () => {
  const { env } = setup(); let prompts = 0;
  const bridge = await sshAskpass({ prompt: async (label, secret) => { prompts++; assert.equal(label, "Enter passphrase:"); assert.equal(secret, true); return "private-passphrase"; } });
  const output = await new Promise<string>((resolve, reject) => {
    const child = spawn(bridge.env.SSH_ASKPASS!, ["Enter passphrase:"], { env: { ...env, ...bridge.env }, stdio: ["ignore", "pipe", "pipe"] });
    let out = ""; child.stdout.on("data", data => out += data.toString()); child.on("error", reject); child.on("close", code => code === 0 ? resolve(out) : reject(new Error("askpass fixture failed")));
  });
  assert.equal(output, "private-passphrase\n"); assert.equal(prompts, 1); const directory = dirname(bridge.env.SSH_ASKPASS!); bridge.close(); assert.equal(existsSync(directory), false);
});

test("stdio SSH authentication leaves MCP stdin clean and signals hardware key interaction", async () => {
  const { root, env } = setup(), command = join(root, "ssh"); let prompts = 0, notices = 0;
  writeFileSync(command, `#!/usr/bin/env node\nconst {spawnSync}=require('node:child_process');
const r=spawnSync(process.env.SSH_ASKPASS,['Password:'],{env:process.env,encoding:'utf8'});
if(r.status!==0||r.stdout.trim()!=='private-password')process.exit(2);
process.stderr.write('Confirm user presence for security key\\n');
require('node:readline').createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line);if(m.id!==undefined)process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,result:{protocolVersion:'2025-06-18',capabilities:{}}})+'\\n')});\n`, { mode: 0o700 });
  const client = new McpClient({ command, args: ["fixture.invalid"] }, env, root, "ssh-fixture", { prompt: async () => { prompts++; return "private-password"; }, notice: () => notices++ });
  try { assert.deepEqual(await client.connect(), []); assert.equal(prompts, 1); assert.equal(notices, 1); } finally { client.close(); }
});

test("disabled servers do not execute commands and can be enabled and removed", async () => {
  const { env, root } = setup(), marker = join(root, "executed"), registry = new ToolRegistry();
  setMcpServer(env, "disabled", { command: "sh", args: ["-c", `touch '${marker}'`], enabled: false });
  const runtime = new McpRuntime(registry, env, root); await runtime.reload(); assert.equal(existsSync(marker), false); assert.equal(runtime.connected("disabled"), false);
  setMcpServer(env, "disabled", null); await runtime.reload(); assert.deepEqual(runtime.configurations(), {}); runtime.close();
});
