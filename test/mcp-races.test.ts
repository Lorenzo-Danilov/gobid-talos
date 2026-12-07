import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { McpRuntime } from "../src/mcp/runtime.js";
import { ToolRegistry } from "../src/tools/registry.js";

for (const scenario of ["reconnect", "disable", "close"] as const) test(`late MCP handshake cannot resurrect a server after ${scenario}`, async t => {
  let initialize = 0, release!: () => void, started!: () => void;
  const firstStarted = new Promise<void>(resolve => { started = resolve; });
  const server = createServer((request, response) => {
    if (request.method === "GET") { response.writeHead(405); response.end(); return; }
    let text = ""; request.on("data", chunk => text += chunk); request.on("end", () => {
      const message = JSON.parse(text);
      if (message.id === undefined) { response.writeHead(202); response.end(); return; }
      const reply = (result: unknown, session?: string) => { response.setHeader("content-type", "application/json"); if (session) response.setHeader("Mcp-Session-Id", session); response.end(JSON.stringify({ jsonrpc: "2.0", id: message.id, result })); };
      if (message.method === "initialize") {
        initialize++;
        if (initialize === 1) { release = () => reply({ protocolVersion: "2025-06-18", capabilities: { tools: {} } }, "old"); started(); }
        else reply({ protocolVersion: "2025-06-18", capabilities: { tools: {} } }, "new");
      } else reply({ tools: [{ name: request.headers["mcp-session-id"] === "old" ? "old" : "new", inputSchema: { type: "object" } }] });
    });
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const tools = new ToolRegistry(), config = { url: `http://127.0.0.1:${(server.address() as { port: number }).port}/mcp`, enabled: true };
  const runtime = new McpRuntime(tools, {}, "/tmp", () => ({ server: config }));
  try {
    const pending = runtime.reload(); await firstStarted;
    if (scenario === "reconnect") await runtime.reconnect("server");
    else if (scenario === "disable") { config.enabled = false; await runtime.reload(); }
    else runtime.close();
    await Promise.race([pending, new Promise((_, reject) => setTimeout(() => reject(new Error("Pending handshake did not stop promptly")), 500))]);
    release();
    assert.equal(tools.get("mcp__server__old"), undefined);
    assert.equal(runtime.connected("server"), scenario === "reconnect");
    assert.equal(!!tools.get("mcp__server__new"), scenario === "reconnect");
  } finally { runtime.close(); }
});
