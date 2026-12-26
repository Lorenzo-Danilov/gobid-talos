import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer, request } from "node:http";
import { connect } from "node:net";
import { startSandboxNetworkProxy } from "../src/core/sandbox-network-proxy.js";
import { normalizeSandboxNetworkRules, sandboxDestination, publicSandboxAddress, resolveSandboxNetworkAddress } from "../src/core/sandbox-network-policy.js";

function get(socketPath: string, url: string): Promise<{ status: number; text: string; location?: string }> {
  return new Promise((done, fail) => {
    const call = request({ socketPath, path: url, headers: { Host: "spoofed.invalid", Connection: "host, close", "Proxy-Authorization": "secret" } }, response => {
      let text = ""; response.on("data", data => text += data); response.on("end", () => done({ status: response.statusCode!, text, location: response.headers.location }));
    }); call.on("error", fail); call.end();
  });
}
test("sandbox allowlists normalize domains and reject private, reserved and mapped addresses by default", () => {
  const rules = normalizeSandboxNetworkRules({ allowedDomains: ["EXAMPLE.COM", "*.example.net"] });
  assert.equal(sandboxDestination(rules, "example.com", 443), "example.com"); assert.equal(sandboxDestination(rules, "a.example.net", 80), "a.example.net");
  for (const host of ["example.net", "example.com.attacker.net", "127.0.0.1"]) assert.throws(() => sandboxDestination(rules, host, 443));
  assert.throws(() => sandboxDestination(rules, "example.com", 22));
  for (const host of ["*", "*.com", "https://example.com", "user@example.com", "example.com/path", "example.com."]) assert.throws(() => normalizeSandboxNetworkRules({ allowedDomains: [host] }));
  for (const address of ["127.0.0.1", "10.0.0.1", "169.254.169.254", "100.64.0.1", "192.168.1.1", "198.18.0.1", "::1", "::ffff:127.0.0.1", "fc00::1", "fe80::1", "2001:db8::1", "2002:7f00:1::"]) assert.equal(publicSandboxAddress(address), false, address);
  for (const address of ["8.8.8.8", "1.1.1.1", "2606:4700:4700::1111", "2001:4860:4860::8888"]) assert.equal(publicSandboxAddress(address), true, address);
});
test("HTTP and CONNECT use approved DNS targets; redirects and direct IPs require separate approval", async t => {
  let upstreamCalls = 0;
  const upstream = createServer((incoming, response) => {
    upstreamCalls++; assert.equal(incoming.headers["proxy-authorization"], undefined); assert.match(incoming.headers.host!, /^allowed\.example:/);
    if (incoming.url === "/redirect") { response.writeHead(302, { Location: "http://denied.example/" }); response.end(); }
    else response.end("approved fixture");
  });
  await new Promise<void>(done => upstream.listen(0, "127.0.0.1", done));
  t.after(() => new Promise<void>(done => upstream.close(() => done())));
  const port = (upstream.address() as { port: number }).port, path = join(mkdtempSync(join(tmpdir(), "sandbox-proxy-")), "network.sock");
  const proxy = await startSandboxNetworkProxy(path, { allowedDomains: ["allowed.example"], allowedPorts: [port], allowPrivateNetwork: true }, { lookup: async () => [{ address: "127.0.0.1", family: 4 }] });
  t.after(() => proxy.close());
  assert.equal((await get(path, `http://allowed.example:${port}/`)).text, "approved fixture");
  assert.equal((await get(path, `http://127.0.0.1:${port}/`)).status, 403);
  assert.equal((await get(path, `http://denied.example:${port}/`)).status, 403);
  const redirect = await get(path, `http://allowed.example:${port}/redirect`); assert.equal(redirect.status, 302);
  assert.equal((await get(path, redirect.location!)).status, 403);
  const socket = connect(path); let received = "";
  await new Promise<void>((done, fail) => {
    socket.on("error", fail); socket.on("connect", () => socket.write(`CONNECT allowed.example:${port} HTTP/1.1\r\nHost: allowed.example\r\n\r\n`));
    socket.on("data", data => { received += data; if (received.includes("200 Connection Established") && !received.includes("GET-SENT")) { received += "GET-SENT"; socket.write(`GET / HTTP/1.1\r\nHost: allowed.example:${port}\r\nConnection: close\r\n\r\n`); } });
    socket.on("close", () => done());
  });
  assert.match(received, /approved fixture/); assert.equal(upstreamCalls, 3);
});
test("a site with several addresses is reached through the first one that answers, and one forbidden address still blocks it", async t => {
  const upstream = createServer((_incoming, response) => response.end("second address"));
  await new Promise<void>(done => upstream.listen(0, "127.0.0.1", done));
  t.after(() => new Promise<void>(done => upstream.close(() => done())));
  const port = (upstream.address() as { port: number }).port, path = join(mkdtempSync(join(tmpdir(), "sandbox-proxy-")), "network.sock");
  const answers: Record<string, { address: string; family: number }[]> = {
    "allowed.example": [{ address: "::1", family: 6 }, { address: "127.0.0.1", family: 4 }],
    "mixed.example": [{ address: "127.0.0.1", family: 4 }, { address: "127.0.0.9", family: 4 }],
    "silent.example": [{ address: "::1", family: 6 }, { address: "127.0.0.2", family: 4 }],
  };
  const proxy = await startSandboxNetworkProxy(path, { allowedDomains: Object.keys(answers), deniedDomains: ["127.0.0.9"], allowedPorts: [port], allowPrivateNetwork: true }, { lookup: async host => answers[host]! });
  t.after(() => proxy.close());
  assert.deepEqual(await get(path, `http://allowed.example:${port}/`), { status: 200, text: "second address", location: undefined });
  for (const host of ["mixed.example", "silent.example"]) assert.equal((await get(path, `http://${host}:${port}/`)).status, 403, host);
  const tunnel = (host: string) => new Promise<string>(done => {
    const socket = connect(path); let received = "", sent = false;
    socket.on("connect", () => socket.write(`CONNECT ${host}:${port} HTTP/1.1\r\nHost: ${host}\r\n\r\n`));
    socket.on("data", data => { received += data; if (!sent && received.includes("200 Connection Established")) { sent = true; socket.write(`GET / HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`); } });
    socket.on("error", () => {}); socket.on("close", () => done(received));
  });
  assert.match(await tunnel("allowed.example"), /second address/);
  assert.match(await tunnel("mixed.example"), /403 Forbidden/);
  assert.doesNotMatch(await tunnel("silent.example"), /200 Connection Established/);
});
test("DNS private answers and later rebinding are checked anew, and abort closes the private listener", async () => {
  const controller = new AbortController(), path = join(mkdtempSync(join(tmpdir(), "sandbox-proxy-dns-")), "network.sock"); let lookups = 0;
  const proxy = await startSandboxNetworkProxy(path, { allowedDomains: ["allowed.example"] }, { signal: controller.signal, lookup: async () => [{ address: ++lookups === 1 ? "127.0.0.1" : "::1", family: lookups === 1 ? 4 : 6 }] });
  try { for (let count = 0; count < 2; count++) assert.equal((await get(path, "http://allowed.example/")).status, 403); assert.equal(lookups, 2); }
  finally { controller.abort(); await proxy.close(); }
  await assert.rejects(get(path, "http://allowed.example/"));
});

test("a DNS answer is pinned per connection and a later private or mixed answer is denied", async () => {
  const rules = normalizeSandboxNetworkRules({ allowedDomains: ["allowed.example"] }); let calls = 0;
  const resolver = async () => [{ address: ++calls === 1 ? "8.8.8.8" : "127.0.0.1", family: 4 }];
  assert.equal(await resolveSandboxNetworkAddress(rules, "allowed.example", 443, resolver), "8.8.8.8");
  await assert.rejects(resolveSandboxNetworkAddress(rules, "allowed.example", 443, resolver), /non consentito/); assert.equal(calls, 2);
  await assert.rejects(resolveSandboxNetworkAddress(rules, "allowed.example", 443, async () => [{ address: "8.8.8.8", family: 4 }, { address: "::1", family: 6 }]), /non consentito/);
});
