import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildBackendConfig } from "../src/backend/config.js";
import { EngineBridge } from "../src/backend/engine.js";
import { createAdminServer } from "../src/backend/admin-server.js";
import { createBackend } from "../src/backend/server.js";
import { IntegrationStore } from "../src/integrations/store.js";

const TOKEN = "admin-test-only-token-with-32-characters";

async function backend(t: TestContext, adminToken: string | undefined) {
  const root = mkdtempSync(join(tmpdir(), "talos-admin-")), managed = join(root, "managed.json");
  writeFileSync(managed, JSON.stringify({ deniedModels: ["vietato/*"], permissions: { deny: ["Bash(rm *)"] }, telemetryEndpoint: "https://raccolta.example.com/segreto",
    automationFlows: { "schede-beni": { description: "Scrive le schede", limits: { costUsd: 2 }, permissions: { ask: ["Bash(git push *)"] }, hooks: { PreToolUse: [{ hooks: [{ type: "command", command: "controlla --chiave valore-riservato" }] }] } } } }));
  const env = { HOME: root, TALOS_CONFIG_DIR: join(root, "config"), TALOS_BACKEND_DATA_DIR: join(root, "data"), TALOS_MANAGED_PERMISSIONS: managed, ...(adminToken ? { TALOS_BACKEND_ADMIN_TOKEN: adminToken } : {}) };
  const app = createBackend(env);
  await new Promise<void>(resolve => app.server.listen(0, "127.0.0.1", resolve));
  t.after(async () => { const closed = app.close(); app.server.closeAllConnections(); await closed; rmSync(root, { recursive: true, force: true }); });
  const { port } = app.server.address() as { port: number };
  const get = (path: string, token = TOKEN, init: RequestInit = {}) => fetch(`http://127.0.0.1:${port}/api/admin${path}`, { headers: { authorization: "Bearer " + token }, ...init });
  return { get, store: new IntegrationStore(env) };
}

test("the admin endpoints need their own token and only read", async t => {
  const off = await backend(t, undefined);
  assert.equal((await off.get("/integrations")).status, 403);
  const { get } = await backend(t, TOKEN);
  assert.equal((await get("/integrations", "sbagliato")).status, 401);
  assert.equal((await get("/integrations?token=" + TOKEN, "")).status, 401);
  assert.equal((await get("/integrations", TOKEN, { method: "POST", headers: { authorization: "Bearer " + TOKEN } })).status, 404);
  assert.throws(() => buildBackendConfig({ TALOS_BACKEND_ADMIN_TOKEN: "corto" }), /32/);
});

test("an admin application sees rules, flows, maps and runs without private details", async t => {
  const { get, store } = await backend(t, TOKEN);
  store.register({ id: "schede-beni", name: "Schede", nodes: [{ id: "scrivi", kind: "talos" }] });
  const run = store.startRun("schede-beni");
  store.step("schede-beni", run.id, { node: "scrivi", state: "completed", usage: { requests: 1, inputTokens: 7, outputTokens: 2, costUsd: 0.1 } });
  const text = await (await get("/enterprise")).text(), rules = JSON.parse(text);
  assert.deepEqual(rules.rules.deniedModels, ["vietato/*"]);
  assert.deepEqual(rules.rules.permissions.deny, ["Bash(rm *)"]);
  assert.equal(rules.flows[0].description, "Scrive le schede");
  assert.deepEqual(rules.flows[0].rules.limits, { costUsd: 2 });
  assert.deepEqual(rules.flows[0].rules.hookEvents, ["PreToolUse"]);
  assert.doesNotMatch(text, /valore-riservato|raccolta\.example/);
  const { integrations } = await (await get("/integrations")).json();
  assert.equal(integrations[0].lastRun.usage.inputTokens, 7);
  assert.equal((await (await get("/integrations/schede-beni")).json()).nodes.length, 1);
  assert.equal((await (await get("/integrations/schede-beni/runs")).json()).runs[0].stepCount, 1);
  const detail = await (await get("/integrations/schede-beni/runs/" + run.id)).json();
  assert.equal(detail.steps[0].node, "scrivi");
  assert.equal("pid" in detail, false);
  assert.equal((await get("/integrations/manca")).status, 404);
  assert.equal((await get("/integrations/..%2F..%2Fdata")).status, 404);
});

test("the company endpoints alone do not open chats, accounts or browser access", async t => {
  const root = mkdtempSync(join(tmpdir(), "talos-admin-only-")), admin = createAdminServer({ HOME: root, TALOS_CONFIG_DIR: join(root, "config"), TALOS_BACKEND_ADMIN_TOKEN: TOKEN });
  await new Promise<void>(resolve => admin.server.listen(0, "127.0.0.1", resolve));
  t.after(async () => { await admin.close(); rmSync(root, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${(admin.server.address() as { port: number }).port}`, headers = { authorization: "Bearer " + TOKEN };
  assert.equal((await fetch(base + "/api/admin/integrations", { headers })).status, 200);
  assert.equal((await fetch(base + "/api/admin/integrations")).status, 401);
  for (const path of ["/api/conversations", "/api/auth/me", "/api/health", "/ws?conversation=x"]) assert.equal((await fetch(base + path, { headers })).status, 404, path);
  assert.equal((await fetch(base + "/api/auth/login", { method: "POST", body: "{}", headers })).status, 404);
  assert.equal((await fetch(base + "/api/admin/integrations", { headers: { ...headers, origin: "https://altro.example.com" } })).status, 403);
  assert.throws(() => createAdminServer({ TALOS_BACKEND_HOST: "0.0.0.0", TALOS_BACKEND_ADMIN_TOKEN: TOKEN }), /loopback/);
});

test("the backend does not approve actions by itself when the company forbids it", async t => {
  const root = mkdtempSync(join(tmpdir(), "talos-backend-rules-")), managed = join(root, "managed.json"), target = join(root, "scritto.txt");
  const model = createServer((req, res) => {
    let body = "";
    req.on("data", chunk => { body += chunk; }).on("end", () => {
      if (!req.url?.endsWith("/chat/completions")) { res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ data: [{ id: "prova" }] })); return; }
      const done = JSON.parse(body).messages.some((message: { role: string }) => message.role === "tool");
      const delta = done ? { content: "fatto" } : { tool_calls: [{ index: 0, id: "w1", type: "function", function: { name: "write_file", arguments: JSON.stringify({ path: target, content: "x" }) } }] };
      res.setHeader("content-type", "text/event-stream");
      res.end(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: done ? "stop" : "tool_calls" }] })}\n\ndata: [DONE]\n\n`);
    });
  });
  await new Promise<void>(resolve => model.listen(0, "127.0.0.1", resolve));
  const { port } = model.address() as { port: number };
  const added: Record<string, string> = { HOME: root, TALOS_CONFIG_DIR: join(root, "config"), TALOS_MANAGED_PERMISSIONS: managed, LMSTUDIO_HOST: `http://127.0.0.1:${port}`, TALOS_MODELS_DEV: "0", TALOS_DEFAULT_TRUST: "deny", TALOS_COMPLETENESS: "0" };
  const saved = Object.fromEntries(Object.keys(added).map(key => [key, process.env[key]]));
  Object.assign(process.env, added);
  t.after(() => { for (const [key, value] of Object.entries(saved)) if (value === undefined) delete process.env[key]; else process.env[key] = value; model.closeAllConnections(); model.close(); rmSync(root, { recursive: true, force: true }); });
  const config = buildBackendConfig({ TALOS_BACKEND_CWD: root, TALOS_BACKEND_DATA_DIR: join(root, "data"), TALOS_BACKEND_AUTO_APPROVE: "1" });
  writeFileSync(managed, JSON.stringify({ permissionModes: [] }));
  const refused = await new EngineBridge(config).promptCollect("chat-regole", "lmstudio/prova", "scrivi");
  assert.ok(refused.some(event => event.type === "tool_result"), JSON.stringify(refused).slice(0, 600));
  assert.equal(existsSync(target), false);
  writeFileSync(managed, JSON.stringify({ permissionModes: ["bypassPermissions"] }));
  await new EngineBridge(config).promptCollect("chat-libera", "lmstudio/prova", "scrivi");
  assert.equal(existsSync(target), true);
});
