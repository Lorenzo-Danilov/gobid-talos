import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type IncomingHttpHeaders } from "node:http";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { McpClient } from "../src/mcp/client.js";
import { normalizeMcpConfig } from "../src/mcp/config.js";
import { encodeHeaderValue, headerParams, requestHeaders } from "../src/mcp/request-headers.js";

const VERSION = "2026-07-28", META = "io.modelcontextprotocol/", signal = new AbortController().signal;
interface Message { readonly id?: number; readonly method: string; readonly params: Record<string, unknown> & { readonly _meta?: Record<string, unknown> } }
interface Seen { readonly message: Message; readonly headers: IncomingHttpHeaders }
type Reply = { readonly status?: number; readonly result?: unknown; readonly error?: unknown };

const tool = (name: string, properties: unknown) => ({ name, inputSchema: { type: "object", properties } });
const TOOLS = [tool("query", { region: { type: "string", "x-mcp-header": "Region" }, sql: { type: "string" } }), tool("broken", { list: { type: "array", items: { type: "string", "x-mcp-header": "Bad" } } })];

async function http(t: { after(fn: () => void): void }, answer: (message: Message, seen: readonly Seen[]) => Reply | undefined) {
  const seen: Seen[] = [];
  const server = createServer((request, response) => {
    let body = ""; request.on("data", chunk => body += chunk); request.on("end", () => {
      if (request.method !== "POST") { response.writeHead(405); response.end(); seen.push({ message: { method: request.method!, params: {} }, headers: request.headers }); return; }
      const message = JSON.parse(body) as Message; seen.push({ message, headers: request.headers });
      if (message.method === "subscriptions/listen") {
        response.writeHead(200, { "content-type": "text/event-stream" });
        response.write(`data: ${JSON.stringify({ jsonrpc: "2.0", method: "notifications/tools/list_changed", params: { _meta: { [META + "subscriptionId"]: message.id } } })}\n\n`); return;
      }
      const reply = answer(message, seen) ?? { status: 404, error: { code: -32601, message: "Method not found" } };
      response.writeHead(reply.status ?? 200, { "content-type": "application/json" });
      response.end(JSON.stringify({ jsonrpc: "2.0", id: message.id, ...(reply.error ? { error: reply.error } : { result: reply.result }) }));
    });
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const client = new McpClient({ url: `http://127.0.0.1:${(server.address() as { port: number }).port}/mcp` }, {}, tmpdir()); t.after(() => client.close());
  return { client, seen, methods: () => seen.map(({ message }) => message.method) };
}

function modern(message: Message): Reply | undefined {
  if (message.method === "initialize") return { status: 400, error: { code: -32020, message: "Header mismatch" } };
  if (message.method === "server/discover") return { result: { supportedVersions: [VERSION], capabilities: { tools: { listChanged: true } }, instructions: "Use query" } };
  if (message.method === "tools/list") return { result: { tools: TOOLS } };
  if (message.method === "tools/call") return { result: { resultType: "complete", content: [{ type: "text", text: "rows" }] } };
  return undefined;
}

test("a server without handshake is discovered and every request carries version, identity and matching headers", async t => {
  const { client, seen, methods } = await http(t, modern), changes: string[] = [];
  assert.deepEqual((await client.connect()).map(({ name }) => name), ["query"]);
  assert.equal(client.instructions, "Use query");
  assert.match(JSON.stringify(await client.call("query", { region: "città", sql: "select 1" }, signal)), /rows/);
  client.onNotification(method => changes.push(method));
  for (let i = 0; i < 50 && !changes.length; i++) await new Promise(resolve => setTimeout(resolve, 20));
  assert.deepEqual(changes, ["notifications/tools/list_changed"]);
  await client.notifyRootsChanged();
  assert.deepEqual(methods(), ["initialize", "server/discover", "tools/list", "tools/call", "subscriptions/listen"]);
  for (const { message, headers } of seen.slice(1)) {
    assert.equal(headers["mcp-protocol-version"], VERSION);
    assert.equal(headers["mcp-method"], message.method);
    assert.equal(headers["mcp-session-id"], undefined);
    assert.equal(message.params._meta?.[META + "protocolVersion"], VERSION);
    assert.ok(message.params._meta?.[META + "clientInfo"] && message.params._meta[META + "clientCapabilities"]);
  }
  assert.equal(seen[3]!.headers["mcp-name"], "query");
  assert.equal(seen[3]!.headers["mcp-param-region"], encodeHeaderValue("città"));
  assert.deepEqual(seen[4]!.message.params["notifications"], { toolsListChanged: true });
});

test("a refused header reloads the tools and repeats the call once", async t => {
  const calls = (seen: readonly Seen[]) => seen.filter(({ message }) => message.method === "tools/call").length;
  const { client, methods } = await http(t, (message, seen) => message.method === "tools/call" && calls(seen) === 1 ? { status: 400, error: { code: -32020, message: "Header mismatch" } } : modern(message));
  await client.connect();
  assert.match(JSON.stringify(await client.call("query", {}, signal)), /rows/);
  assert.deepEqual(methods().slice(2), ["tools/list", "tools/call", "tools/list", "tools/call"]);
});

test("servers with the handshake see the same traffic as before and an unknown version is named", async t => {
  const old = await http(t, message => message.method === "initialize" ? { result: { protocolVersion: "2025-11-25", capabilities: { tools: {} } } } : message.id === undefined ? { result: {} } : modern(message));
  assert.equal((await old.client.connect()).length, 2);
  assert.deepEqual(old.methods(), ["initialize", "notifications/initialized", "tools/list"]);
  assert.ok(old.seen.every(({ headers }) => headers["mcp-method"] === undefined));
  const future = await http(t, message => message.method === "server/discover" ? { status: 400, error: { code: -32022, message: "Unsupported", data: { supported: ["2030-01-01"] } } } : { status: 400, error: { code: -32022, message: "Unsupported" } });
  await assert.rejects(future.client.connect(), /Versione MCP non supportata/);
  const wrong = await http(t, () => undefined);
  await assert.rejects(wrong.client.connect(), /HTTP 404/);
});

test("a local server without handshake works and hears about a stopped call", async t => {
  const root = mkdtempSync(join(tmpdir(), "talos-stateless-")), path = join(root, "server.mjs"), log = join(root, "log.txt");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(path, `import { createInterface } from 'node:readline'; import { appendFileSync } from 'node:fs';
const send = x => process.stdout.write(JSON.stringify({jsonrpc:'2.0',...x})+'\\n');
createInterface({input:process.stdin}).on('line', line=>{ const m=JSON.parse(line); appendFileSync(${JSON.stringify(log)}, m.method+'\\n');
if(m.method==='notifications/cancelled')return;
if(m.params?._meta?.['io.modelcontextprotocol/protocolVersion']!=='${VERSION}')return send({id:m.id,error:{code:-32602,message:'missing metadata'}});
if(m.method==='server/discover')return send({id:m.id,result:{supportedVersions:['${VERSION}'],capabilities:{tools:{}}}});
if(m.method==='tools/list')return send({id:m.id,result:{tools:[{name:'work',inputSchema:{type:'object'}}]}});
if(m.params.arguments.quick)send({id:m.id,result:{content:[{type:'text',text:'done'}]}});});`);
  const client = new McpClient(normalizeMcpConfig({ command: process.execPath, args: [path] }), { ...process.env, TALOS_CONFIG_DIR: root }, root);
  t.after(() => client.close());
  assert.equal((await client.connect()).length, 1);
  assert.match(JSON.stringify(await client.call("work", { quick: true }, signal)), /done/);
  await assert.rejects(client.call("work", {}, AbortSignal.timeout(200)));
  for (let i = 0; i < 50 && !readFileSync(log, "utf8").includes("cancelled"); i++) await new Promise(resolve => setTimeout(resolve, 20));
  assert.deepEqual(readFileSync(log, "utf8").trim().split("\n"), ["initialize", "server/discover", "tools/list", "tools/call", "tools/call", "notifications/cancelled"]);
});

test("header values and annotations follow the specification", () => {
  assert.deepEqual(["us-west1", " padded ", "line1\nline2", "=?base64?literal?="].map(encodeHeaderValue), ["us-west1", "=?base64?IHBhZGRlZCA=?=", "=?base64?bGluZTEKbGluZTI=?=", "=?base64?PT9iYXNlNjQ/bGl0ZXJhbD89?="]);
  const read = (properties: unknown) => headerParams({ type: "object", properties } as Record<string, unknown>);
  const nested = read({ at: { type: "object", properties: { zone: { type: "integer", "x-mcp-header": "Zone" } } }, on: { type: "boolean", "x-mcp-header": "On" } })!;
  assert.deepEqual(requestHeaders("tools/call", { name: "x", arguments: { at: { zone: 7 }, on: false } }, nested), { "Mcp-Method": "tools/call", "Mcp-Name": "x", "Mcp-Param-Zone": "7", "Mcp-Param-On": "false" });
  assert.deepEqual(requestHeaders("tools/list", { name: "x" }), { "Mcp-Method": "tools/list" });
  assert.deepEqual(read({ "x-mcp-header": { type: "string" } }), []);
  for (const bad of [{ a: { type: "number", "x-mcp-header": "A" } }, { a: { type: "string", "x-mcp-header": "" } }, { a: { type: "string", "x-mcp-header": "A\r\nB" } }, { a: { type: "string", "x-mcp-header": "A" }, b: { type: "string", "x-mcp-header": "a" } }, { a: { anyOf: [{ type: "string", "x-mcp-header": "A" }] } }])
    assert.equal(read(bad), undefined, JSON.stringify(bad));
});
