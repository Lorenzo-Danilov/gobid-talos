import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, chmodSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { gzipSync } from "node:zlib";
import { structuredHttpRequest } from "../src/tools/http-request.js";
import type { ToolContext } from "../src/core/types.js";

async function fixture(t: { after(fn: () => void): void }, handler: (req: IncomingMessage, res: ServerResponse) => void) {
  const root = mkdtempSync("/tmp/tu-"), path = join(root, "bridge.sock"); chmodSync(root, 0o700);
  const server = createServer(handler); await new Promise<void>(resolve => server.listen(path, resolve));
  t.after(() => { server.closeAllConnections(); server.close(); rmSync(root, { recursive: true, force: true }); });
  const ctx: ToolContext = { cwd: root, fsRoots: [], env: { TALOS_NO_GLOBAL_CONFIG: "1" }, sessionId: "main", signal: new AbortController().signal, confirm: async () => true };
  return { root, path, ctx };
}
const unsupported = process.platform === "win32";

test("Unix redirects stay on the socket with URL Host/path and never use a TCP target", { skip: unsupported }, async t => {
  let tcpCalls = 0; const tcp = createServer((_req, res) => { tcpCalls++; res.end("WRONG"); });
  await new Promise<void>(resolve => tcp.listen(0, "127.0.0.1", resolve)); t.after(() => { tcp.closeAllConnections(); tcp.close(); });
  const target = `http://127.0.0.1:${(tcp.address() as { port: number }).port}/final?q=1`;
  const calls: { url?: string; host?: string; private?: string }[] = [];
  const f = await fixture(t, (req, res) => {
    calls.push({ url: req.url, host: req.headers.host, private: req.headers["x-private"] as string | undefined });
    if (req.url === "/start") { res.writeHead(302, { location: target }); res.end(); }
    else { res.writeHead(503, { "content-encoding": "gzip" }); res.end(gzipSync("socket-response")); }
  });
  const response = await structuredHttpRequest({ url: "http://bridge/start", socketPath: f.path, headers: { "x-private": "private" } }, f.ctx);
  assert.equal(response.status, 503); assert.equal(response.ok, false); assert.equal(response.text, "socket-response");
  assert.equal(tcpCalls, 0); assert.equal(calls.length, 2); assert.equal(calls[0]!.host, "bridge");
  assert.equal(calls[1]!.url, "/final?q=1"); assert.equal(calls[1]!.private, undefined);
});

test("Unix sockets require private canonical paths, live file permission and explicit consent", { skip: unsupported }, async t => {
  let calls = 0; const f = await fixture(t, (_req, res) => { calls++; res.end("ok"); });
  const input = { url: "http://bridge/", socketPath: f.path };
  await assert.rejects(structuredHttpRequest(input, { ...f.ctx, confirm: async () => false }), /non autorizzata/);
  await assert.rejects(structuredHttpRequest(input, { ...f.ctx, permissionDecision: () => "deny" }), /permessi file/);
  await assert.rejects(structuredHttpRequest(input, { ...f.ctx, env: { TALOS_SANDBOX: "1" } }), /sandbox/);
  await assert.rejects(structuredHttpRequest({ ...input, socketPath: "relative.sock" }, f.ctx), /non valido/);
  const link = join(f.root, "link.sock"); symlinkSync(f.path, link);
  await assert.rejects(structuredHttpRequest({ ...input, socketPath: link }, f.ctx), /canonico/);
  const file = join(f.root, "file"); writeFileSync(file, "data");
  await assert.rejects(structuredHttpRequest({ ...input, socketPath: file }, f.ctx), /proprietario/);
  chmodSync(f.root, 0o755); await assert.rejects(structuredHttpRequest(input, f.ctx), /directory privata/); chmodSync(f.root, 0o700);
  const asks: string[] = [];
  await assert.rejects(structuredHttpRequest(input, { ...f.ctx, permissionDecision: () => "ask", confirm: async action => { asks.push(action); return false; } }), /regola file/);
  assert.deepEqual(asks, ["permission_rule_ask"]); assert.equal(calls, 0);
});

test("replacement during consent cannot connect to a different Unix server", { skip: unsupported }, async t => {
  let calls = 0; const f = await fixture(t, (_req, res) => { calls++; res.end("old"); });
  const replacement = createServer((_req, res) => { calls++; res.end("replacement"); }); t.after(() => { replacement.closeAllConnections(); replacement.close(); });
  await assert.rejects(structuredHttpRequest({ url: "http://bridge/", socketPath: f.path }, { ...f.ctx, confirm: async () => {
    unlinkSync(f.path); await new Promise<void>(resolve => replacement.listen(f.path, resolve)); return true;
  } }), /Socket o permessi cambiati/);
  assert.equal(calls, 0);
});

test("Unix requests bound compressed bodies and cancel stalled responses", { skip: unsupported }, async t => {
  const f = await fixture(t, (req, res) => {
    if (req.url === "/large") { res.writeHead(200, { "content-encoding": "gzip" }); res.end(gzipSync("a".repeat(64001))); }
    else { res.writeHead(200); res.write("pending"); }
  });
  await assert.rejects(structuredHttpRequest({ url: "http://bridge/large", socketPath: f.path }, f.ctx));
  await assert.rejects(structuredHttpRequest({ url: "http://bridge/stall", socketPath: f.path, timeout_ms: 30 }, f.ctx));
});

test("Unix HTTPS refuses an untrusted certificate even with global TLS verification disabled", { skip: unsupported }, async t => {
  const { execFileSync } = await import("node:child_process");
  const { createServer: createHttpsServer } = await import("node:https");
  const { readFileSync } = await import("node:fs");
  const { nodeHttpRequest } = await import("../src/tools/http-node-transport.js");
  const root = mkdtempSync("/tmp/tlsu-"), path = join(root, "bridge.sock"); chmodSync(root, 0o700);
  t.after(() => rmSync(root, { recursive: true, force: true }));
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", join(root, "key.pem"), "-out", join(root, "cert.pem"), "-days", "1", "-subj", "/CN=wrong.invalid"], { stdio: "ignore" });
  let requests = 0;
  const server = createHttpsServer({ key: readFileSync(join(root, "key.pem")), cert: readFileSync(join(root, "cert.pem")) }, (_req, res) => { requests++; res.end("must-not-send-credentials"); });
  server.on("tlsClientError", () => {});
  await new Promise<void>(resolve => server.listen(path, resolve)); t.after(() => { server.closeAllConnections(); server.close(); });
  const previous = process.env.NODE_TLS_REJECT_UNAUTHORIZED; process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
  try {
    await assert.rejects(nodeHttpRequest(new URL("https://api.anthropic.com/"), { method: "GET", headers: new Headers({ "x-api-key": "fixture-key" }), socketPath: path, signal: AbortSignal.timeout(2000) }), /cert|self.signed|TLS/i);
    assert.equal(requests, 0);
  } finally { if (previous === undefined) delete process.env.NODE_TLS_REJECT_UNAUTHORIZED; else process.env.NODE_TLS_REJECT_UNAUTHORIZED = previous; }
});

test("socket file access preserves host guards even through the tool executor", { skip: unsupported }, async t => {
  const { ToolRegistry } = await import("../src/tools/registry.js");
  const { builtinTools } = await import("../src/tools/builtin.js");
  const { createToolExecutor } = await import("../src/core/tool-executor.js");
  let calls = 0; const f = await fixture(t, (_req, res) => { calls++; res.end("must not run"); });
  const tools = new ToolRegistry(); for (const tool of builtinTools) tools.register(tool);
  const invoke = createToolExecutor({ ...f.ctx, tools, guardToolCall: call => { if (call.name === "read_file") throw Error("Host denies socket read"); } });
  const result = await invoke({ type: "tool_call", id: "socket", name: "web_fetch", input: { url: "http://bridge/", socketPath: f.path, structured: true } });
  assert.equal(result.isError, true); assert.match(result.output, /Host denies socket read/); assert.equal(calls, 0);
  let revoked = false;
  const changing = createToolExecutor({ ...f.ctx, tools,
    confirm: async () => { revoked = true; return true; },
    guardToolCall: call => { if (call.name === "read_file" && revoked) throw Error("Host revoked socket access"); },
  });
  const late = await changing({ type: "tool_call", id: "socket-late", name: "web_fetch", input: { url: "http://bridge/", socketPath: f.path, structured: true } });
  assert.equal(late.isError, true); assert.match(late.output, /Host revoked socket access/); assert.equal(calls, 0);
});

test("native HTTP address pinning does not resolve the URL hostname a second time", async t => {
  const { nodeHttpRequest } = await import("../src/tools/http-node-transport.js");
  const seen: string[] = [];
  const server = createServer((req, res) => { seen.push(req.headers.host ?? ""); res.end("pinned"); });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve)); t.after(() => { server.closeAllConnections(); server.close(); });
  const port = (server.address() as { port: number }).port, url = new URL(`http://never-resolve.invalid:${port}/route`);
  const response = await nodeHttpRequest(url, { method: "GET", headers: new Headers(), signal: AbortSignal.timeout(2000), address: "127.0.0.1" });
  assert.equal(await response.text(), "pinned"); assert.deepEqual(seen, [`never-resolve.invalid:${port}`]);
});
