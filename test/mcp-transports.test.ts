import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { McpClient } from "../src/mcp/client.js";
import { normalizeMcpConfig } from "../src/mcp/config.js";
import { consumeEventStream } from "../src/mcp/event-stream.js";

test("SSE parser preserves data whitespace, split CRLF, id-only resets and rejects null IDs", async () => {
  const encoder = new TextEncoder(), seen: unknown[] = [];
  const stream = new ReadableStream<Uint8Array>({ start(controller) {
    for (const part of ["id: one\r", "\ndata:  spaced\r\ndata: next\r", "\n\r\nid:\n\nid: bad\0id\ndata: ok\n\n"]) controller.enqueue(encoder.encode(part)); controller.close();
  } });
  await consumeEventStream(new Response(stream, { headers: { "content-type": "text/event-stream" } }), async event => { seen.push(event); }, new AbortController().signal);
  assert.deepEqual(seen, [{ type: "message", data: " spaced\nnext", id: "one" }, { type: "message", data: "", id: "" }, { type: "message", data: "ok" }]);
});

test("HTTP notification reconnect sends Last-Event-ID and delivers replayed events only once", async t => {
  let streams = 0, calls = 0;
  const server = createServer((request, response) => {
    if (request.method === "GET") {
      streams++; response.writeHead(200, { "content-type": "text/event-stream" });
      const first = 'id: event-one\ndata: {"jsonrpc":"2.0","method":"notifications/first"}\n\n';
      if (streams === 1) { response.end(first); return; }
      assert.equal(request.headers["last-event-id"], "event-one");
      response.write(first + 'id: event-two\ndata: {"jsonrpc":"2.0","method":"notifications/second"}\n\n'); return;
    }
    let body = ""; request.on("data", chunk => body += chunk); request.on("end", () => {
      const message = JSON.parse(body); if (message.method === "tools/call") calls++;
      if (message.id === undefined) { response.writeHead(202); response.end(); return; }
      response.setHeader("content-type", "application/json"); response.end(JSON.stringify({ jsonrpc: "2.0", id: message.id, result: result(message.method) }));
    });
  });
  const port = await listen(server); t.after(() => { server.closeAllConnections(); server.close(); });
  const client = new McpClient({ url: `http://127.0.0.1:${port}/mcp` }, {}, "/tmp"), seen: string[] = [];
  try {
    await client.connect();
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("reconnect timeout")), 5000);
      client.onNotification(method => { seen.push(method); if (method === "notifications/second") { clearTimeout(timer); resolve(); } });
    });
    assert.deepEqual(seen, ["notifications/first", "notifications/second"]); assert.equal(calls, 0);
  } finally { client.close(); }
});

const result = (method: unknown) => method === "initialize" ? { protocolVersion: "2025-06-18", capabilities: { tools: { listChanged: true } } }
  : method === "tools/list" ? { tools: [{ name: "echo", inputSchema: { type: "object" } }] } : { content: [{ type: "text", text: "CONNECTED" }] };
async function listen(server: ReturnType<typeof createServer>) { await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve)); return (server.address() as { port: number }).port; }

test("legacy SSE negotiates its same-origin POST endpoint and returns actual tool results", async t => {
  let stream: import("node:http").ServerResponse;
  const server = createServer((request, response) => {
    if (request.method === "GET") { stream = response; response.writeHead(200, { "content-type": "text/event-stream" }); response.write("event: endpoint\ndata: /messages\n\n"); return; }
    let body = ""; request.on("data", chunk => body += chunk); request.on("end", () => {
      const message = JSON.parse(body); response.writeHead(202); response.end();
      if (message.id !== undefined) stream.write("event: message\ndata: " + JSON.stringify({ jsonrpc: "2.0", id: message.id, result: result(message.method) }) + "\n\n");
    });
  });
  const port = await listen(server); t.after(() => { server.closeAllConnections(); server.close(); });
  const client = new McpClient(normalizeMcpConfig({ type: "sse", url: `http://127.0.0.1:${port}/sse` }), {}, "/tmp");
  try { assert.equal((await client.connect())[0]?.name, "echo"); assert.match(JSON.stringify(await client.call("echo", {}, new AbortController().signal)), /CONNECTED/); }
  finally { client.close(); }
});

test("Streamable HTTP keeps a separate GET notification stream open", async t => {
  const server = createServer((request, response) => {
    if (request.method === "GET") { response.writeHead(200, { "content-type": "text/event-stream" }); response.write('data: {"jsonrpc":"2.0","method":"notifications/tools/list_changed"}\n\n'); return; }
    let body = ""; request.on("data", chunk => body += chunk); request.on("end", () => { const message = JSON.parse(body);
      if (message.id === undefined) { response.writeHead(202); response.end(); return; }
      response.setHeader("content-type", "application/json"); response.end(JSON.stringify({ jsonrpc: "2.0", id: message.id, result: result(message.method) }));
    });
  });
  const port = await listen(server); t.after(() => { server.closeAllConnections(); server.close(); });
  const client = new McpClient({ url: `http://127.0.0.1:${port}/mcp` }, {}, "/tmp");
  try {
    await client.connect();
    await new Promise<void>((resolve, reject) => { const timer = setTimeout(() => reject(new Error("notification timeout")), 2000);
      client.onNotification(method => { if (method === "notifications/tools/list_changed") { clearTimeout(timer); resolve(); } });
    });
  } finally { client.close(); }
});

test("WebSocket MCP uses masked client frames, explicit headers and JSON-RPC responses", async t => {
  const sockets = new Set<import("node:stream").Duplex>(), server = createServer();
  server.on("upgrade", (request, socket) => {
    assert.equal(request.headers["authorization"], "Bearer fixture"); sockets.add(socket); socket.on("close", () => sockets.delete(socket));
    const accept = createHash("sha1").update(request.headers["sec-websocket-key"] + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    let buffer = Buffer.alloc(0);
    socket.on("data", chunk => { buffer = Buffer.concat([buffer, chunk]); while (buffer.length >= 2) {
      const opcode = buffer[0]! & 15; let length = buffer[1]! & 127, offset = 2;
      assert.ok(buffer[1]! & 128); if (length === 126) { if (buffer.length < 4) return; length = buffer.readUInt16BE(2); offset = 4; }
      if (buffer.length < offset + 4 + length) return;
      const mask = buffer.subarray(offset, offset + 4), payload = Buffer.from(buffer.subarray(offset + 4, offset + 4 + length)); buffer = buffer.subarray(offset + 4 + length);
      for (let index = 0; index < payload.length; index++) payload[index] = payload[index]! ^ mask[index % 4]!;
      if (opcode === 8) { socket.end(); return; }
      const message = JSON.parse(payload.toString()); if (message.id === undefined) continue;
      const body = Buffer.from(JSON.stringify({ jsonrpc: "2.0", id: message.id, result: result(message.method) }));
      const header = body.length < 126 ? Buffer.from([0x81, body.length]) : Buffer.from([0x81, 126, body.length >> 8, body.length & 255]); socket.write(Buffer.concat([header, body]));
    } });
  });
  const port = await listen(server); t.after(() => { for (const socket of sockets) socket.destroy(); server.close(); });
  const client = new McpClient(normalizeMcpConfig({ type: "ws", url: `ws://127.0.0.1:${port}/mcp`, headers: { Authorization: "Bearer fixture" } }), {}, "/tmp");
  try { assert.equal((await client.connect())[0]?.name, "echo"); assert.match(JSON.stringify(await client.call("echo", {}, new AbortController().signal)), /CONNECTED/); }
  finally { client.close(); }
});
