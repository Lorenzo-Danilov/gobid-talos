import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deniedDomain, proxyRules } from "../src/core/denied-domains.js";
import { managedPolicy } from "../src/core/managed-policy.js";
import { strictestPolicy } from "../src/core/policy-merge.js";
import { resetSandboxHostRequests, takeDeniedSandboxHosts } from "../src/core/sandbox-network-requests.js";
import { normalizeSandboxNetworkRules, resolveSandboxNetworkAddress, sandboxDestination } from "../src/core/sandbox-network-policy.js";
import { sandboxBackend, sandboxPolicy, saveSandboxPolicy, type SandboxPolicy } from "../src/core/sandbox.js";
import { bashTool } from "../src/tools/builtin.js";

const open: SandboxPolicy = { enabled: true, network: true, protectCredentials: true, writePaths: [], denyReadPaths: [] };
const environment = (): NodeJS.ProcessEnv => ({ ...process.env, TALOS_CONFIG_DIR: mkdtempSync(join(tmpdir(), "talos-denied-")), TALOS_NO_GLOBAL_CONFIG: "0", TALOS_SANDBOX: "1", TALOS_SANDBOX_NETWORK: "1" });
const rules = (policy: Partial<SandboxPolicy>) => normalizeSandboxNetworkRules(proxyRules({ ...open, ...policy }, []));

test("un sito vietato comprende i sottodomini, ogni maiuscola e il punto finale", () => {
  for (const host of ["male.example", "www.male.example", "MALE.example", "a.b.male.example."]) assert.ok(deniedDomain(["male.example"], host), host);
  for (const host of ["nonmale.example", "male.example.org", "example"]) assert.ok(!deniedDomain(["male.example"], host), host);
  assert.ok(deniedDomain(["*.male.example"], "www.male.example"));
  assert.ok(!deniedDomain(["*.male.example"], "male.example"));
});

test("senza elenco dei consentiti passa tutto tranne i vietati e gli indirizzi numerici", () => {
  const network = rules({ deniedDomains: ["Male.example"] });
  assert.equal(sandboxDestination(network, "bene.example", 443), "bene.example");
  for (const host of ["male.example", "www.male.example", "male.example.", "8.8.8.8", "[2606:4700::1]"]) assert.throws(() => sandboxDestination(network, host, 443), /vietata/, host);
  assert.throws(() => sandboxDestination(network, "bene.example", 22), /negata/);
});

test("il divieto vince sui consentiti, con la rete spenta non passa niente", () => {
  const network = rules({ allowedDomains: ["*.example.com"], deniedDomains: ["cattivo.example.com"] });
  assert.equal(sandboxDestination(network, "ok.example.com", 443), "ok.example.com");
  assert.throws(() => sandboxDestination(network, "cattivo.example.com", 443), /vietata/);
  assert.throws(() => sandboxDestination(rules({ network: false, deniedDomains: ["male.example"] }), "bene.example", 443), /negata/);
});

test("un nome che porta a un indirizzo vietato viene fermato", async () => {
  const network = rules({ deniedDomains: ["8.8.8.8"] }), at = (address: string) => async () => [{ address, family: 4 }];
  await assert.rejects(resolveSandboxNetworkAddress(network, "altro.example", 443, at("8.8.8.8")));
  assert.equal(await resolveSandboxNetworkAddress(network, "altro.example", 443, at("1.1.1.1")), "1.1.1.1");
});

test("i siti vietati si salvano da soli e quelli dell'azienda si aggiungono", () => {
  const env = environment();
  saveSandboxPolicy(env, { ...open, deniedDomains: ["Mio.example"] });
  assert.deepEqual(sandboxPolicy(env).deniedDomains, ["mio.example"]);
  assert.equal(sandboxPolicy(env).allowedDomains, undefined);
  const file = join(env["TALOS_CONFIG_DIR"]!, "azienda.json"), other = join(env["TALOS_CONFIG_DIR"]!, "altra.json");
  writeFileSync(file, JSON.stringify({ sandbox: { deniedDomains: ["azienda.example"] } }));
  writeFileSync(other, JSON.stringify({ sandbox: { deniedDomains: ["altra.example"] } }));
  assert.deepEqual(sandboxPolicy({ ...env, TALOS_MANAGED_PERMISSIONS: file }).deniedDomains, ["azienda.example", "mio.example"]);
  const policies = [file, other].map(path => managedPolicy({ TALOS_MANAGED_PERMISSIONS: path }, join(env["TALOS_CONFIG_DIR"]!, "manca.json")));
  assert.deepEqual(strictestPolicy(policies[0]!, policies[1]!).sandbox?.deniedDomains, ["azienda.example", "altra.example"]);
  assert.throws(() => saveSandboxPolicy(env, { ...open, deniedDomains: ["https://male.example"] }));
});

test("i comandi veri non raggiungono un sito vietato e Talos non propone di permetterlo", async t => {
  if (process.platform !== "linux" || !sandboxBackend() || !existsSync("/usr/bin/python3")) { t.skip("serve la sandbox di Linux"); return; }
  const env = environment(), cwd = mkdtempSync(join(tmpdir(), "talos-denied-cwd-"));
  let requests = 0;
  const server = createServer((_request, response) => { requests++; response.end("arrivato"); });
  await new Promise<void>(done => server.listen(0, "127.0.0.1", done));
  t.after(() => server.close());
  const port = (server.address() as { port: number }).port;
  const fetchPage = async () => JSON.stringify(await bashTool.handler({ command: `/usr/bin/python3 -c "import urllib.request;print(urllib.request.urlopen('http://localhost:${port}/',timeout=4).read())"`, timeout_seconds: 10 },
    { cwd, env, sessionId: "denied", signal: new AbortController().signal, confirm: async () => true }));
  resetSandboxHostRequests();
  saveSandboxPolicy(env, { ...open, deniedDomains: ["altro.example"], allowedPorts: [port], allowPrivateNetwork: true });
  assert.match(await fetchPage(), /arrivato/);
  saveSandboxPolicy(env, { ...open, deniedDomains: ["localhost"], allowedPorts: [port], allowPrivateNetwork: true });
  assert.match(await fetchPage(), /403/);
  saveSandboxPolicy(env, { ...open, allowedDomains: ["localhost"], deniedDomains: ["localhost"], allowedPorts: [port], allowPrivateNetwork: true });
  assert.match(await fetchPage(), /403/);
  assert.equal(requests, 1);
  assert.deepEqual(takeDeniedSandboxHosts(), []);
});
