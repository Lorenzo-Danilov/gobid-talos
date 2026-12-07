import { test } from "node:test";
import assert from "node:assert/strict";
import { AnthropicProvider } from "../src/providers/anthropic.js";
import { AnthropicOAuthProvider } from "../src/providers/anthropic-oauth.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { MiddlewareRegistry } from "../src/extensions/middleware.js";
import { HttpAuthorizationVault, httpAuthorizationVault } from "../src/tools/http-authorization.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { registerModServices } from "../src/tools/mod-services.js";
import { buildConfig } from "../src/core/config.js";
import { structuredHttpRequest } from "../src/tools/http-request.js";
import type { ToolContext } from "../src/core/types.js";

function fixture() {
  const middleware = new MiddlewareRegistry(), providers = new ProviderRegistry(), provider = new AnthropicProvider("private-fixture-key"); providers.register(provider);
  const model = `anthropic/${provider.models[0]}`; let now = 1000;
  const vault = new HttpAuthorizationVault(middleware, () => providers, () => model, () => now);
  const remove = vault.register("caller");
  const ctx: ToolContext = { cwd: process.cwd(), sessionId: "main", signal: new AbortController().signal, confirm: async () => true };
  const origin = <T>(run: () => Promise<T>, plugin = "caller") => middleware.withOrigin({ plugin, tier: "user" }, run);
  return { vault, providers, provider, ctx, origin, remove, expire: () => { now += 600001; } };
}

test("opaque HTTP grants require consent and bind owner, session, provider, expiry and endpoint", async () => {
  const f = fixture(), url = new URL("https://api.anthropic.com/v1/models");
  await assert.rejects(f.origin(() => f.vault.authorize({ ...f.ctx, confirm: async () => false })), /rifiutata/);
  const grant = await f.origin(() => f.vault.authorize(f.ctx)); assert.ok(grant); assert.equal(grant.kind, "api-key");
  assert.doesNotMatch(JSON.stringify(grant), /private-fixture-key/);
  assert.equal((await f.origin(() => f.vault.credential(grant.handle, url, f.ctx))).secret, "private-fixture-key");
  for (const target of ["http://api.anthropic.com", "https://api.anthropic.com.evil.test", "https://api.anthropic.com:444", "https://evil.test"]) await assert.rejects(f.origin(() => f.vault.credential(grant.handle, new URL(target), f.ctx)), /endpoint HTTPS/);
  await assert.rejects(f.origin(() => f.vault.credential(grant.handle, url, f.ctx), "other"), /estranea/);
  await assert.rejects(f.origin(() => f.vault.credential(grant.handle, url, { ...f.ctx, sessionId: "worker" })), /estranea/);
  f.expire(); await assert.rejects(f.origin(() => f.vault.credential(grant.handle, url, f.ctx)), /scaduta/);
  const next = await f.origin(() => f.vault.authorize(f.ctx)); assert.ok(next);
  f.remove(); f.vault.register("caller"); await assert.rejects(f.origin(() => f.vault.credential(next.handle, url, f.ctx)), /estranea/);
});

test("provider replacement and impersonation do not reuse a session credential", async () => {
  const f = fixture(), url = new URL("https://api.anthropic.com");
  const grant = await f.origin(() => f.vault.authorize(f.ctx)); assert.ok(grant);
  f.providers.register(new AnthropicProvider("replacement"));
  await assert.rejects(f.origin(() => f.vault.credential(grant.handle, url, f.ctx)), /cambiata/);
  f.providers.register({ id: "anthropic", models: f.provider.models, complete: async () => ({ text: "", toolCalls: [], stopReason: "end" }) });
  assert.equal(await f.origin(() => f.vault.authorize(f.ctx)), null);
});

test("OAuth handles use the native bearer credential without exporting it", async () => {
  const providers = new ProviderRegistry(), middleware = new MiddlewareRegistry();
  const provider = new AnthropicOAuthProvider({ accessToken: "private-bearer", refreshToken: "", expiresAt: 0 }, {}); providers.register(provider);
  const vault = new HttpAuthorizationVault(middleware, () => providers, () => `claude-code/${provider.models[0]}`); vault.register("caller");
  const ctx: ToolContext = { cwd: process.cwd(), sessionId: "main", signal: new AbortController().signal, confirm: async () => true };
  await middleware.withOrigin({ plugin: "caller", tier: "user" }, async () => {
    const grant = await vault.authorize(ctx); assert.ok(grant); assert.equal(grant.kind, "bearer");
    assert.doesNotMatch(JSON.stringify(grant), /private-bearer/);
    assert.equal((await vault.credential(grant.handle, new URL("https://api.anthropic.com"), ctx)).secret, "private-bearer");
  });
});

test("HTTP applies auth host-side, redacts echoed credentials and refuses authenticated cross-origin redirects", async () => {
  const tools = new ToolRegistry(), providers = new ProviderRegistry(), provider = new AnthropicProvider("private-fixture-key"); providers.register(provider);
  const config = buildConfig({ cwd: process.cwd(), model: `anthropic/${provider.models[0]}`, env: { TALOS_NO_GLOBAL_CONFIG: "1" } });
  registerModServices(tools, () => providers, () => config); const vault = httpAuthorizationVault(tools)!; vault.register("caller");
  const ctx: ToolContext = { cwd: process.cwd(), tools, env: { TALOS_NO_GLOBAL_CONFIG: "1" }, sessionId: "main", signal: new AbortController().signal, confirm: async () => true };
  await tools.middleware.withOrigin({ plugin: "caller", tier: "user" }, async () => {
    const grant = await vault.authorize(ctx); assert.ok(grant); let sent = 0;
    const response = await structuredHttpRequest({ url: "https://api.anthropic.com/v1/models", auth: grant.handle }, ctx, async (url, options) => {
      sent++; assert.equal(url.origin, "https://api.anthropic.com"); assert.equal(options.headers.get("x-api-key"), "private-fixture-key");
      return new Response("echo private-fixture-key", { headers: { "x-echo": "private-fixture-key" } });
    });
    assert.equal(response.text, "echo [REDACTED]"); assert.equal(response.headers["x-echo"], "[REDACTED]"); assert.equal(sent, 1);
    await assert.rejects(structuredHttpRequest({ url: "https://api.anthropic.com/start", auth: grant.handle }, ctx, async () => {
      sent++; return new Response(null, { status: 302, headers: { location: "https://evil.test/" } });
    }), /Redirect autenticato/); assert.equal(sent, 2);
    await assert.rejects(structuredHttpRequest({ url: "https://api.anthropic.com/start", auth: grant.handle }, ctx, async () => { throw Error("private-fixture-key transport failure"); }), error => String(error).includes("[REDACTED]") && !String(error).includes("private-fixture-key"));
    await assert.rejects(structuredHttpRequest({ url: "https://api.anthropic.com", auth: grant.handle }, { ...ctx, env: { TALOS_SANDBOX: "1", TALOS_SANDBOX_NETWORK: "0" } }), /sandbox/);
  });
});

test("a plugin named engine cannot authorize calls made by the model's core origin", async () => {
  const f = fixture(); f.vault.register("engine");
  await assert.rejects(f.origin(() => f.vault.authorize(f.ctx), "missing"), /plugin e una sessione/);
  await assert.rejects(f.vault.authorize(f.ctx), /plugin e una sessione/);
  const grant = await f.origin(() => f.vault.authorize(f.ctx), "engine"); assert.ok(grant);
  await assert.rejects(f.vault.credential(grant.handle, new URL("https://api.anthropic.com"), f.ctx), /estranea/);
});
