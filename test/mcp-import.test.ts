import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { configuredMcpServers, importMcpCandidates, mcpConfigPath, normalizeMcpConfig, saveMcpCandidates } from "../src/mcp/config.js";
import { McpRuntime } from "../src/mcp/runtime.js";
import { McpClient } from "../src/mcp/client.js";
import { ToolRegistry } from "../src/tools/registry.js";

test("MCP import normalizes Claude, Cursor and VS Code maps without changing the source", () => {
  const root = mkdtempSync(join(tmpdir(), "talos-mcp-import-")), path = join(root, "source.json");
  const env = { HOME: root, TALOS_CONFIG_DIR: join(root, "talos") };
  const source = JSON.stringify({ mcpServers: { echo: { command: "node", args: ["server.js"], env: { TOKEN: "private" } },
    disabled: { command: "bad", disabled: true }, legacy: { url: "https://example.com/sse", type: "sse" } },
    projects: { [root]: { mcpServers: { project: { url: "https://example.com/mcp", headers: { Authorization: "Bearer private" } } } } } });
  writeFileSync(path, source);
  const result = importMcpCandidates(path, root);
  assert.equal(result.candidates.length, 4); assert.equal(result.skipped.length, 0);
  assert.deepEqual(saveMcpCandidates(env, result.candidates).imported, ["echo", "disabled", "legacy", "project"]);
  assert.deepEqual(saveMcpCandidates(env, result.candidates).conflicts, ["echo", "disabled", "legacy", "project"]);
  assert.equal(configuredMcpServers(env)["disabled"]?.enabled, false);
  assert.equal(configuredMcpServers(env)["echo"]?.env?.["TOKEN"], "private");
  assert.equal(statSync(mcpConfigPath(env)).mode & 0o777, 0o600);
  assert.equal(readFileSync(path, "utf8"), source);
  writeFileSync(path, JSON.stringify({ servers: { vscode: { command: "node" } } }));
  assert.equal(importMcpCandidates(path, root).candidates[0]?.name, "vscode");
  writeFileSync(path, JSON.stringify({ mcp: { servers: { nested: { url: "https://example.com/mcp" } } } }));
  assert.equal(importMcpCandidates(path, root).candidates[0]?.name, "nested");
  const codex = join(root, "config.toml");
  writeFileSync(codex, '[mcp_servers.codex]\nurl = "https://example.com/mcp"\nbearer_token_env_var = "TOKEN"\n');
  const fromCodex = importMcpCandidates(codex, root).candidates[0]!;
  assert.equal(fromCodex.name, "codex");
  assert.equal(fromCodex.config.headers?.["Authorization"], "Bearer ${TOKEN}");
  assert.throws(() => normalizeMcpConfig({ url: "file:///etc/passwd" }));
  assert.throws(() => normalizeMcpConfig({ command: "node", args: [42] }));
  writeFileSync(mcpConfigPath(env), "invalid-json");
  assert.throws(() => saveMcpCandidates(env, result.candidates));
  assert.equal(readFileSync(mcpConfigPath(env), "utf8"), "invalid-json");
});

test("imported stdio tools reconnect from disk, honor permissions and preserve MCP results", async () => {
  const root = mkdtempSync(join(tmpdir(), "talos-mcp-runtime-")), fixture = join(root, "server.mjs");
  writeFileSync(fixture, `import { createInterface } from 'node:readline';
    createInterface({input:process.stdin}).on('line', line => {
      const m=JSON.parse(line); if(m.id===undefined)return;
      const result=m.method==='initialize'?{protocolVersion:'2025-06-18',capabilities:{tools:{}}}:
        m.method==='tools/list'?{tools:[{name:'echo',description:'Echo fixture',inputSchema:{type:'object'}}]}:
        {content:[{type:'text',text:m.params.arguments.text}],structuredContent:{ok:true}};
      process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,result})+'\\n');
    });`);
  const env = { ...process.env, TALOS_CONFIG_DIR: join(root, "talos") };
  saveMcpCandidates(env, [{ name: "fixture", source: fixture, config: { command: process.execPath, args: [fixture] } }]);
  const registry = new ToolRegistry(), runtime = new McpRuntime(registry, env, root);
  try {
    await runtime.reload(); assert.equal(runtime.errors.size, 0);
    const tool = registry.get("mcp__fixture__echo")!;
    assert.ok(tool); assert.equal(registry.isDeferred(tool.name), true);
    let confirmations = 0;
    const signal = new AbortController().signal;
    const denied = await tool.handler({ text: "secret" }, { cwd: root, signal,
      confirm: async () => { confirmations++; return false; } });
    assert.deepEqual(denied, { content: [{ type: "text", text: "Azione MCP non autorizzata" }], isError: true });
    const result = await tool.handler({ text: "hello" }, { cwd: root, signal,
      confirm: async () => { confirmations++; return true; } });
    assert.deepEqual(result, { content: [{ type: "text", text: "hello" }], structuredContent: { ok: true } });
    assert.equal(confirmations, 2);
    const revision = registry.revision; await runtime.reload(); assert.equal(registry.revision, revision);
  } finally { runtime.close(); }
  assert.equal(registry.get("mcp__fixture__echo"), undefined);
});

test("Streamable HTTP negotiates sessions, sends initialized and reads SSE tool results", async t => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const methods: string[] = [];
  globalThis.fetch = (async (_url: unknown, init: RequestInit) => {
    const message = JSON.parse(String(init.body)), headers = new Headers(init.headers);
    methods.push(message.method);
    assert.equal(headers.get("Authorization"), "Bearer fixture");
    if (message.method !== "initialize") {
      assert.equal(headers.get("Mcp-Session-Id"), "session-fixture");
      assert.equal(headers.get("MCP-Protocol-Version"), "2025-06-18");
    }
    if (message.id === undefined) return new Response(null, { status: 202 });
    const result = message.method === "initialize" ? { protocolVersion: "2025-06-18", capabilities: { tools: {} } }
      : message.method === "tools/list" ? { tools: [{ name: "echo", inputSchema: { type: "object" } }] }
      : { content: [{ type: "text", text: "HTTP result" }] };
    const body = JSON.stringify({ jsonrpc: "2.0", id: message.id, result });
    return new Response(message.method === "tools/call" ? `data: ${body}\n\n` : body,
      { headers: { "Content-Type": message.method === "tools/call" ? "text/event-stream" : "application/json", "Mcp-Session-Id": "session-fixture" } });
  }) as typeof fetch;
  const client = new McpClient({ url: "https://example.com/mcp", headers: { Authorization: "Bearer ${TOKEN}" } }, { TOKEN: "fixture" }, tmpdir());
  try {
    assert.equal((await client.connect()).length, 1);
    assert.deepEqual(await client.call("echo", {}, new AbortController().signal), { content: [{ type: "text", text: "HTTP result" }] });
    assert.deepEqual(methods, ["initialize", "notifications/initialized", "tools/list", "tools/call"]);
  } finally { client.close(); }
});
