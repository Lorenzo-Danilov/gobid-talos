import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyCorporateTls, corporateTls, presentsIdentity } from "../src/core/corporate-tls.js";
import { proxySettings } from "../src/core/network.js";

const withOpenssl = spawnSync("openssl", ["version"]).status === 0;
function folder(t: TestContext): string {
  const root = mkdtempSync(join(tmpdir(), "corporate-tls-"));
  t.after(() => { applyCorporateTls({}); rmSync(root, { recursive: true, force: true }); });
  return root;
}

test("the proxy never captures addresses on this computer", () => {
  assert.equal(proxySettings({}), undefined);
  assert.deepEqual(proxySettings({ TALOS_HTTP_PROXY: "http://proxy:8080", NO_PROXY: "intranet, localhost" }),
    { HTTPS_PROXY: "http://proxy:8080", HTTP_PROXY: "http://proxy:8080", NO_PROXY: "intranet,localhost,127.0.0.1,[::1]" });
});

test("company settings win over the user's and the identity can be limited to some hosts", t => {
  const root = folder(t), managed = join(root, "managed.json");
  for (const name of ["company.pem", "mine.pem"]) writeFileSync(join(root, name), name);
  writeFileSync(managed, JSON.stringify({ network: { caFile: join(root, "company.pem"), clientCertHosts: ["*.example.com"] } }));
  const settings = corporateTls({ TALOS_MANAGED_PERMISSIONS: managed, TALOS_CA_FILE: join(root, "mine.pem"), TALOS_CLIENT_CERT: join(root, "mine.pem"), TALOS_CLIENT_CERT_HOSTS: "*" })!;
  assert.deepEqual(settings.ca, ["company.pem"]);
  assert.equal(settings.identity?.key, "mine.pem");
  assert.equal(presentsIdentity(settings, "AI.example.com"), true);
  assert.equal(presentsIdentity(settings, "example.org"), false);
  assert.equal(presentsIdentity(settings, undefined), false);
  assert.equal(corporateTls({}), undefined);
  assert.throws(() => corporateTls({ TALOS_CA_FILE: join(root, "missing.pem") }), /Certificato non leggibile/);
});

test("a gateway that requires a certificate accepts only the configured identity", { skip: !withOpenssl }, async t => {
  const root = folder(t), at = (name: string) => join(root, name);
  const openssl = (...args: string[]) => execFileSync("openssl", args, { cwd: root, stdio: "ignore" });
  writeFileSync(at("san.txt"), "subjectAltName=DNS:localhost\n");
  openssl("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", "ca.key", "-out", "ca.crt", "-subj", "/CN=Company", "-days", "1");
  for (const name of ["server", "client"]) {
    openssl("req", "-newkey", "rsa:2048", "-nodes", "-keyout", `${name}.key`, "-out", `${name}.csr`, "-subj", `/CN=${name}`);
    openssl("x509", "-req", "-in", `${name}.csr`, "-CA", "ca.crt", "-CAkey", "ca.key", "-CAcreateserial", "-out", `${name}.crt`, "-days", "1", "-extfile", "san.txt");
  }
  const server = createServer({ key: readFileSync(at("server.key")), cert: readFileSync(at("server.crt")), ca: readFileSync(at("ca.crt")), requestCert: true, rejectUnauthorized: true }, (_request, response) => { response.end("welcome"); });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve)); t.after(() => server.close());
  const open = async () => (await fetch(`https://localhost:${(server.address() as AddressInfo).port}/`, { headers: { connection: "close" } })).text();
  await assert.rejects(open());
  applyCorporateTls({ TALOS_CA_FILE: at("ca.crt") });
  await assert.rejects(open());
  applyCorporateTls({ TALOS_CA_FILE: at("ca.crt"), TALOS_CLIENT_CERT: at("client.crt"), TALOS_CLIENT_KEY: at("client.key") });
  assert.equal(await open(), "welcome");
  assert.throws(() => applyCorporateTls({ TALOS_CLIENT_CERT: at("client.crt"), TALOS_CLIENT_KEY: at("server.key") }), /Certificati aziendali non validi/);
});
