import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { McpRuntime } from "../src/mcp/runtime.js";
import { normalizeMcpConfig, type McpConnectionConfig } from "../src/mcp/config.js";
import { startsOnFirstUse } from "../src/mcp/tool-cache.js";
import { normalizeMcpToolResult, textFromMcpToolResult } from "../src/mcp/protocol.js";
import type { ToolContext } from "../src/core/types.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { registerMcpTools } from "../src/tools/mcp-tools.js";
import { mcpSidebarState } from "../src/tui/session-sidebar-source.js";

const signal = new AbortController().signal;
function fixture(t: { after(fn: () => void): void }, over: Partial<McpConnectionConfig> = {}, extraEnv: NodeJS.ProcessEnv = {}, capabilities = "{tools:{},prompts:{}}", instructions = "") {
  const root = mkdtempSync(join(tmpdir(), "talos-first-use-")), path = join(root, "server.mjs"), starts = join(root, "starts"), tool = join(root, "tool");
  writeFileSync(tool, "work");
  writeFileSync(path, `import { createInterface } from 'node:readline'; import { appendFileSync, readFileSync } from 'node:fs';
appendFileSync(${JSON.stringify(starts)},'x'); if(readFileSync(${JSON.stringify(tool)},'utf8')==='broken')process.exit(1);
const send = x => process.stdout.write(JSON.stringify({jsonrpc:'2.0',...x})+'\\n');
createInterface({input:process.stdin}).on('line', line=>{ const m=JSON.parse(line); if(m.id===undefined)return; const done=result=>send({id:m.id,result});
if(m.method==='initialize')return done({protocolVersion:'2025-06-18',capabilities:${capabilities}${instructions ? ",instructions:" + JSON.stringify(instructions) : ""}});
if(m.method==='tools/list')return done({tools:[{name:readFileSync(${JSON.stringify(tool)},'utf8'),description:'Does work',inputSchema:{type:'object'}}]});
if(m.method==='prompts/list')return done({prompts:[{name:'review'}]});
if(m.method==='prompts/get')return done({messages:[{role:'user',content:{type:'text',text:'Review it'}}]});
if(m.params?.arguments?.crash)process.exit(1);
done({content:[{type:'text',text:'worked'}]});});`);
  const env = { ...process.env, TALOS_CONFIG_DIR: root, ...extraEnv }, servers: Record<string, McpConnectionConfig> = { lab: { command: process.execPath, args: [path], startup: "lazy", ...over } };
  const open = () => { const registry = new ToolRegistry(), runtime = new McpRuntime(registry, env, root, () => ({ ...servers })); t.after(() => runtime.close()); return { registry, runtime }; };
  const ctx = (over: Partial<ToolContext> = {}): ToolContext => ({ cwd: root, signal, confirm: async () => true, ...over });
  const warm = async () => { const { runtime } = open(); await runtime.reload(); runtime.close(); };
  return { root, path, tool, env, servers, open, ctx, warm, started: () => existsSync(starts) ? readFileSync(starts, "utf8").length : 0 };
}
const call = async (registry: ToolRegistry, name: string, ctx: ToolContext, input = {}) => normalizeMcpToolResult(await registry.get(name)!.handler(input, ctx));

test("the default starts servers right away; only local commands can wait", () => {
  const config = normalizeMcpConfig({ command: "node" });
  assert.equal(startsOnFirstUse(config, {}), false); assert.equal(startsOnFirstUse(config, { TALOS_MCP_LAZY: "1" }), true);
  assert.equal(startsOnFirstUse(normalizeMcpConfig({ command: "node", startup: "eager" }), { TALOS_MCP_LAZY: "1" }), false);
  const lazy = { startup: "lazy" as const };
  assert.equal(startsOnFirstUse(normalizeMcpConfig({ command: "node", ...lazy }), {}), true);
  for (const other of [{ url: "https://mcp.example/mcp", ...lazy }, { command: "ssh", ...lazy }, { command: "node", authCommand: { command: "login" }, ...lazy }]) assert.equal(startsOnFirstUse(normalizeMcpConfig(other), {}), false);
  assert.equal(startsOnFirstUse(normalizeMcpConfig({ command: "node", ...lazy }), { TALOS_NO_GLOBAL_CONFIG: "1" }), false);
  assert.throws(() => normalizeMcpConfig({ command: "node", startup: "sometimes" }), /startup/);
});

test("a known server waits for an authorised call, then starts once for parallel calls", async t => {
  const f = fixture(t); await f.warm(); assert.equal(f.started(), 1);
  assert.equal(statSync(join(f.root, "mcp-tools-cache.json")).mode & 0o777, 0o600);
  const { registry, runtime } = f.open(); await runtime.reload();
  assert.equal(f.started(), 1); assert.equal(registry.get("mcp__lab__work")!.description, "Does work"); assert.equal(runtime.prompts()[0]?.name, "review");
  assert.equal(runtime.connected("lab"), false); assert.equal(mcpSidebarState(runtime, "lab", true), "resting");
  assert.equal((await call(registry, "mcp__lab__work", f.ctx({ confirm: async () => false }))).isError, true); assert.equal(f.started(), 1);
  const results = await Promise.all([call(registry, "mcp__lab__work", f.ctx()), call(registry, "mcp__lab__work", f.ctx())]);
  assert.deepEqual(results.map(textFromMcpToolResult), ["worked", "worked"]); assert.equal(f.started(), 2); assert.equal(mcpSidebarState(runtime, "lab", true), "connected");
});

test("a never seen server and a changed configuration or program start immediately", async t => {
  const f = fixture(t), first = f.open(); await first.runtime.reload(); assert.equal(first.runtime.connected("lab"), true); first.runtime.close();
  f.servers["lab"] = { ...f.servers["lab"]!, env: { MODE: "other" } };
  const changed = f.open(); await changed.runtime.reload(); assert.equal(changed.runtime.connected("lab"), true); changed.runtime.close();
  appendFileSync(f.path, "\n");
  const updated = f.open(); await updated.runtime.reload(); assert.equal(updated.runtime.connected("lab"), true); assert.equal(f.started(), 3); updated.runtime.close();
  const known = f.open(); await known.runtime.reload(); assert.equal(known.runtime.connected("lab"), false);
});

test("a tool that disappeared is reported and the saved list is refreshed", async t => {
  const f = fixture(t); await f.warm(); writeFileSync(f.tool, "renamed");
  const { registry, runtime } = f.open(); await runtime.reload();
  const gone = await call(registry, "mcp__lab__work", f.ctx());
  assert.equal(gone.isError, true); assert.match(textFromMcpToolResult(gone), /non offre più/);
  assert.equal(registry.get("mcp__lab__work"), undefined); assert.ok(registry.get("mcp__lab__renamed")); runtime.close();
  const next = f.open(); await next.runtime.reload(); assert.ok(next.registry.get("mcp__lab__renamed")); assert.equal(next.runtime.connected("lab"), false);
});

test("the saved list never brings back a server that is no longer allowed", async t => {
  const f = fixture(t); await f.warm();
  const { registry, runtime } = f.open(); await runtime.reload(); const tool = registry.get("mcp__lab__work")!;
  delete f.servers["lab"];
  await assert.rejects(Promise.resolve(tool.handler({}, f.ctx())), /non è più permesso/); assert.equal(f.started(), 1); assert.equal(registry.get("mcp__lab__work"), undefined);
  const untrusted = f.open(); await untrusted.runtime.reload(); assert.equal(untrusted.registry.get("mcp__lab__work"), undefined);
  const policy = join(f.root, "managed.json"); writeFileSync(policy, JSON.stringify({ allowedMcpServers: [{ name: "approved" }] }));
  const g = fixture(t); await g.warm();
  const governed = new ToolRegistry(), blocked = new McpRuntime(governed, { ...g.env, TALOS_MANAGED_PERMISSIONS: policy }, g.root, () => ({ ...g.servers })); t.after(() => blocked.close());
  await blocked.reload(); assert.equal(governed.get("mcp__lab__work"), undefined); assert.equal(g.started(), 1);
});

test("a failed start explains itself and can be retried; a crash returns to waiting", async t => {
  const f = fixture(t); await f.warm(); writeFileSync(f.tool, "broken");
  const { registry, runtime } = f.open(); await runtime.reload();
  await assert.rejects(call(registry, "mcp__lab__work", f.ctx()), /non si è avviato/);
  writeFileSync(f.tool, "work"); assert.equal(textFromMcpToolResult(await call(registry, "mcp__lab__work", f.ctx())), "worked");
  await assert.rejects(call(registry, "mcp__lab__work", f.ctx(), { crash: true }));
  const until = Date.now() + 1000; while (!runtime.onDemand("lab") && Date.now() < until) await new Promise(done => setTimeout(done, 10));
  assert.equal(textFromMcpToolResult(await call(registry, "mcp__lab__work", f.ctx())), "worked");
});

test("prompts start a waiting server, servers that push events never wait", async t => {
  const f = fixture(t); await f.warm();
  const { registry, runtime } = f.open(); registerMcpTools(registry, f.env, runtime, new McpRuntime(registry, f.env, f.root, () => ({}))); await runtime.reload();
  assert.match(textFromMcpToolResult(await call(registry, "mcp_list", f.ctx())), /ready_on_first_use/); assert.equal(f.started(), 1);
  assert.match(textFromMcpToolResult(await call(registry, "mcp_get_prompt", f.ctx(), { server: "lab", name: "review" })), /Review it/); assert.equal(f.started(), 2);
  const pushing = fixture(t, {}, {}, "{tools:{},experimental:{'claude/channel':{}}}"); await pushing.warm();
  const again = pushing.open(); await again.runtime.reload(); assert.equal(again.runtime.connected("lab"), true);
});

test("the server's instructions are known before it starts and go away with it", async t => {
  const f = fixture(t, {}, {}, undefined, "Cerca prima con work."); await f.warm(); assert.equal(f.started(), 1);
  const { registry, runtime } = f.open(); await runtime.reload();
  assert.equal(f.started(), 1); assert.deepEqual(runtime.instructions(), [{ server: "lab", text: "Cerca prima con work." }]);
  await call(registry, "mcp__lab__work", f.ctx()); assert.deepEqual(runtime.instructions(), [{ server: "lab", text: "Cerca prima con work." }]);
  runtime.disconnect("lab"); assert.deepEqual(runtime.instructions(), []);
});
