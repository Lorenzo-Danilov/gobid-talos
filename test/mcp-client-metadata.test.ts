import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:net";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { McpOAuth, type McpOAuthUi } from "../src/mcp/oauth.js";
import { credentialKey, readMcpCredential, writeMcpCredential } from "../src/mcp/auth-store.js";
import { mcpOAuthConfig, normalizeMcpConfig, type McpConnectionConfig } from "../src/mcp/config.js";
import { CLIENT_METADATA_ADDRESS, CLIENT_METADATA_PORTS, clientMetadataDocument, clientMetadataPorts, clientMetadataUrl } from "../src/mcp/client-metadata.js";

const ADDRESS = "https://docs.example/talos/client.json";
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const environment = () => ({ TALOS_CONFIG_DIR: mkdtempSync(join(tmpdir(), "talos-cimd-")) });

interface Scenario { readonly supported?: boolean; readonly registration?: boolean; readonly document?: unknown; readonly methods?: readonly string[] }
async function signIn(t: { after(fn: () => void): void }, env: NodeJS.ProcessEnv, config: McpConnectionConfig, scenario: Scenario) {
  const original = globalThis.fetch, seen = { documents: 0, registrations: [] as Record<string, unknown>[], clientId: "", redirect: "", secret: null as string | null };
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    if (url === ADDRESS || url === CLIENT_METADATA_ADDRESS) { seen.documents++; return scenario.document === undefined ? json({}, 404) : json(scenario.document); }
    if (url.includes("oauth-protected-resource")) return json({ authorization_servers: ["https://auth.example"] });
    if (url.includes("well-known")) return json({ issuer: "https://auth.example", authorization_endpoint: "https://auth.example/authorize", token_endpoint: "https://auth.example/token",
      ...(scenario.registration ? { registration_endpoint: "https://auth.example/register" } : {}), ...(scenario.supported ? { client_id_metadata_document_supported: true } : {}),
      ...(scenario.methods ? { token_endpoint_auth_methods_supported: scenario.methods } : {}) });
    if (url.endsWith("/register")) { seen.registrations.push(JSON.parse(String(init?.body)) as Record<string, unknown>); return json({ client_id: "registered-client" }); }
    const body = new URLSearchParams(String(init?.body)); seen.secret = body.get("client_secret");
    return json({ access_token: "access", token_type: "Bearer" });
  }) as typeof fetch;
  const ui: McpOAuthUi = { confirm: async () => true, authorize: async raw => {
    const url = new URL(raw); seen.clientId = url.searchParams.get("client_id")!; seen.redirect = url.searchParams.get("redirect_uri")!;
    const callback = new URL(seen.redirect); callback.searchParams.set("code", "code"); callback.searchParams.set("state", url.searchParams.get("state")!); return callback.href;
  } };
  try { await new McpOAuth("fixture", config, env).login(ui, new AbortController().signal); } finally { globalThis.fetch = original; }
  return seen;
}
const server = (oauth?: McpConnectionConfig["oauth"]): McpConnectionConfig => ({ type: "http", url: "https://mcp.example/mcp", ...(oauth ? { oauth } : {}) });

test("the ready-to-publish document is exactly what the client presents", () => {
  const ready = JSON.parse(readFileSync(new URL("../docs/oauth/talos-mcp-client.json", import.meta.url), "utf8")) as Record<string, unknown>;
  assert.deepEqual(ready, clientMetadataDocument(String(ready["client_id"])));
  assert.deepEqual(clientMetadataPorts(ready, String(ready["client_id"])), CLIENT_METADATA_PORTS);
  assert.equal(ready["client_secret"], undefined);
  assert.equal(ready["client_id"], CLIENT_METADATA_ADDRESS);
});

test("client document addresses and contents are validated", () => {
  assert.equal(clientMetadataUrl(ADDRESS).href, ADDRESS);
  for (const bad of ["http://docs.example/client.json", "https://docs.example", "https://docs.example/", "https://user:pw@docs.example/a.json", "https://docs.example/a.json#x", "https://docs.example/a.json?x=1", "https://docs.example/a/../b.json", "https://docs.example/a/%2e%2e/b.json", "client.json"])
    assert.throws(() => clientMetadataUrl(bad), /non valido/, bad);
  const document = clientMetadataDocument(ADDRESS);
  assert.deepEqual(clientMetadataPorts({ ...document, client_id: "https://docs.example/other.json" }, ADDRESS), []);
  assert.deepEqual(clientMetadataPorts({ ...document, client_name: "" }, ADDRESS), []);
  assert.deepEqual(clientMetadataPorts({ ...document, token_endpoint_auth_method: "client_secret_post" }, ADDRESS), []);
  assert.deepEqual(clientMetadataPorts({ ...document, redirect_uris: ["https://docs.example/callback", "http://localhost/callback"] }, ADDRESS), []);
});

test("the address option survives saving and environment expansion", () => {
  const saved = normalizeMcpConfig(server({ clientMetadataUrl: "${DOC}" }));
  assert.equal(mcpOAuthConfig(saved, { DOC: ADDRESS }).oauth?.clientMetadataUrl, ADDRESS);
  assert.equal(credentialKey("fixture", normalizeMcpConfig(server({ scopes: "read" }))), credentialKey("fixture", server({ scopes: "read" })));
});

test("a supporting server gets the document address, without registration, on a listed port", async t => {
  const env = environment(), seen = await signIn(t, env, server({ clientMetadataUrl: ADDRESS }), { supported: true, registration: true, document: clientMetadataDocument(ADDRESS) });
  assert.equal(seen.clientId, ADDRESS); assert.equal(seen.registrations.length, 0); assert.equal(seen.secret, null);
  assert.ok((clientMetadataDocument(ADDRESS)["redirect_uris"] as string[]).includes(seen.redirect));
  const again = await signIn(t, { ...env, TALOS_MCP_CLIENT_METADATA_URL: ADDRESS }, server(), { supported: true, document: clientMetadataDocument(ADDRESS) });
  assert.equal(again.clientId, ADDRESS);
});

test("registration is the fallback when the document cannot be used", async t => {
  const document = clientMetadataDocument(ADDRESS);
  for (const scenario of [{ supported: false, document }, { supported: true }, { supported: true, document: { ...document, client_id: "https://evil.example/x.json" } }, { supported: true, document, methods: ["client_secret_basic"] }]) {
    const seen = await signIn(t, environment(), server({ clientMetadataUrl: ADDRESS }), { ...scenario, registration: true });
    assert.equal(seen.clientId, "registered-client"); assert.equal(seen.registrations[0]?.["application_type"], "native");
    assert.deepEqual(seen.registrations[0]?.["redirect_uris"], [seen.redirect]);
  }
  await assert.rejects(signIn(t, environment(), server({ clientMetadataUrl: ADDRESS }), { supported: true }), /Documento client OAuth/);
  const plain = await signIn(t, { ...environment(), TALOS_MCP_CLIENT_METADATA_URL: "off" }, server(), { supported: true, registration: true });
  assert.equal(plain.clientId, "registered-client"); assert.equal(plain.documents, 0);
});

test("configured and already registered clients come before the document", async t => {
  const document = clientMetadataDocument(ADDRESS), scenario = { supported: true, registration: true, document };
  assert.equal((await signIn(t, environment(), server({ clientId: "corporate", clientMetadataUrl: ADDRESS }), scenario)).clientId, "corporate");
  const env = environment(), config = server({ clientMetadataUrl: ADDRESS });
  const stored = { resource: config.url!, issuer: "https://auth.example", tokenEndpoint: "https://auth.example/token", clientId: "earlier", redirectUri: "" };
  writeMcpCredential(env, credentialKey("fixture", config), stored);
  assert.equal((await signIn(t, env, config, scenario)).clientId, "earlier");
  writeMcpCredential(env, credentialKey("fixture", config), { ...stored, issuer: "https://old.example", clientSecret: "old-secret", tokenAuthMethod: "client_secret_post" });
  const moved = await signIn(t, env, config, scenario);
  assert.equal(moved.clientId, ADDRESS); assert.equal(moved.secret, null);
  assert.equal(readMcpCredential(env, credentialKey("fixture", config))?.clientSecret, undefined);
  await assert.rejects(signIn(t, environment(), server({ clientId: "https://docs.example/a/../b.json" }), scenario), /non valido/);
});

test("a busy port moves to the next one listed in the document", async t => {
  const listener = createServer(), port = await new Promise<number>(resolve => listener.listen(0, "127.0.0.1", () => resolve((listener.address() as { port: number }).port)));
  t.after(() => { listener.close(); });
  const document = { ...clientMetadataDocument(ADDRESS), redirect_uris: [`http://localhost:${port}/callback`, `http://localhost:${CLIENT_METADATA_PORTS[2]}/callback`] };
  const seen = await signIn(t, environment(), server({ clientMetadataUrl: ADDRESS }), { supported: true, document });
  assert.equal(seen.redirect, `http://localhost:${CLIENT_METADATA_PORTS[2]}/callback`);
});

test("without settings Talos presents its own document and registers when it is unreachable", async t => {
  const published = await signIn(t, environment(), server(), { supported: true, registration: true, document: clientMetadataDocument(CLIENT_METADATA_ADDRESS) });
  assert.equal(published.clientId, CLIENT_METADATA_ADDRESS); assert.equal(published.registrations.length, 0);
  const missing = await signIn(t, environment(), server(), { supported: true, registration: true });
  assert.equal(missing.clientId, "registered-client"); assert.equal(missing.documents, 1);
  const unsupported = await signIn(t, environment(), server(), { registration: true });
  assert.equal(unsupported.clientId, "registered-client"); assert.equal(unsupported.documents, 0);
});
