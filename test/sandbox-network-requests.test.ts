import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { request } from "node:http";
import { startSandboxNetworkProxy } from "../src/core/sandbox-network-proxy.js";
import { recordDeniedSandboxHost, resetSandboxHostRequests, sessionSandboxHosts, takeDeniedSandboxHosts } from "../src/core/sandbox-network-requests.js";
import { sandboxPolicy, saveSandboxPolicy } from "../src/core/sandbox.js";
import { offerDeniedSandboxHosts, sandboxHostOptions } from "../src/tui/sandbox-network-card.js";

function status(socketPath: string, url: string): Promise<number> {
  return new Promise((done, fail) => { const call = request({ socketPath, path: url }, response => { response.resume(); response.on("end", () => done(response.statusCode!)); }); call.on("error", fail); call.end(); });
}

test("sandbox-network-requests: il proxy segnala gli host negati e la coda si svuota una volta", async t => {
  resetSandboxHostRequests();
  const path = join(mkdtempSync(join(tmpdir(), "sandbox-requests-")), "network.sock"), denied: string[] = [];
  const proxy = await startSandboxNetworkProxy(path, { allowedDomains: ["allowed.example"] }, { lookup: async () => [{ address: "8.8.8.8", family: 4 }], onDenied: host => { denied.push(host); recordDeniedSandboxHost(host); } });
  t.after(() => proxy.close());
  assert.equal(await status(path, "http://denied.example/"), 403);
  assert.deepEqual(denied, ["denied.example"]);
  recordDeniedSandboxHost("denied.example");
  recordDeniedSandboxHost("not a host");
  assert.deepEqual(takeDeniedSandboxHosts(), ["denied.example"]);
  assert.deepEqual(takeDeniedSandboxHosts(), []);
});

test("sandbox-network-card: dopo il turno chiede per ogni host e applica sessione o sempre", async () => {
  resetSandboxHostRequests();
  const env = { ...process.env, TALOS_CONFIG_DIR: mkdtempSync(join(tmpdir(), "sandbox-card-")), TALOS_NO_GLOBAL_CONFIG: "0" };
  saveSandboxPolicy(env, { ...sandboxPolicy(env), enabled: true, network: true, allowedDomains: ["registry.npmjs.org"] });
  for (const host of ["api.example.com", "cdn.example.com", "evil.example.com"]) recordDeniedSandboxHost(host);
  const [session, always, deny] = sandboxHostOptions().map(option => option.label);
  const answers = [session!, always!, deny!], questions: string[] = [];
  const outcomes = await offerDeniedSandboxHosts(async question => { questions.push(question); return answers.shift() ?? null; }, env);
  assert.deepEqual(outcomes.map(outcome => outcome.choice), ["session", "always", "deny"]);
  assert.equal(questions.length, 3);
  assert.match(questions[0]!, /api\.example\.com/);
  assert.deepEqual(sessionSandboxHosts(), ["api.example.com", "cdn.example.com"]);
  assert.deepEqual(sandboxPolicy(env).allowedDomains, ["registry.npmjs.org", "cdn.example.com"]);
  recordDeniedSandboxHost("api.example.com");
  assert.deepEqual(takeDeniedSandboxHosts(), []);
  resetSandboxHostRequests();
});
