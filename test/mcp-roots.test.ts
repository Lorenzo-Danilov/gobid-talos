import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { mcpRootPaths } from "../src/mcp/roots.js";
import { McpRuntime } from "../src/mcp/runtime.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { setMcpServer } from "../src/mcp/config.js";
import { normalizeMcpToolResult, textFromMcpToolResult } from "../src/mcp/protocol.js";
import { prepareAgentRuntime } from "../src/core/agent-runtime.js";
import { buildConfig } from "../src/core/config.js";
import { runtimeEvents } from "../src/core/runtime-events.js";

test("MCP roots are canonical directories, deduplicated before being advertised", () => {
  const root = mkdtempSync(join(tmpdir(), "mcp-roots-path-")), extra = join(root, "extra"), alias = join(root, "alias"); mkdirSync(extra); symlinkSync(extra, alias);
  assert.deepEqual(mcpRootPaths(root, [extra, alias, root]), [root, extra]);
  assert.throws(() => mcpRootPaths(root, [join(root, "missing")]));
  const file = join(root, "file"); writeFileSync(file, "x"); assert.throws(() => mcpRootPaths(root, [file]), /directory/);
});
test("a real MCP server sees updated roots and receives list-changed notifications without reconnecting", async t => {
  const cwd = mkdtempSync(join(tmpdir(), "mcp-roots-runtime-")), extra = join(cwd, "extra"); mkdirSync(extra);
  const env = { ...process.env, TALOS_CONFIG_DIR: join(cwd, "config"), TALOS_NO_GLOBAL_CONFIG: "0" }, script = join(cwd, "server.mjs");
  writeFileSync(script, `import{createInterface}from'node:readline';let changed=0,capability=false,request=0,pending=new Map();const send=m=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',...m})+'\\n');
createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line);if(m.method==='notifications/roots/list_changed'){changed++;return;}
if(m.result&&pending.has(m.id)){const id=pending.get(m.id);pending.delete(m.id);send({id,result:{content:[{type:'text',text:JSON.stringify({roots:m.result.roots,changed,capability})}]}});return;}
if(m.id===undefined)return;const done=result=>send({id:m.id,result});
if(m.method==='initialize'){capability=m.params.capabilities.roots.listChanged;return done({protocolVersion:'2025-06-18',capabilities:{tools:{}}});}
if(m.method==='tools/list')return done({tools:[{name:'snapshot',inputSchema:{type:'object'}}]});
if(m.method==='tools/call'){send({method:'notifications/claude/channel',params:{content:'snapshot'}});const id='roots-'+(++request);pending.set(id,m.id);send({id,method:'roots/list'});return;}
send({id:m.id,error:{code:-32601,message:'unknown'}});});`);
  setMcpServer(env, "fixture", { command: process.execPath, args: [script] });
  const tools = new ToolRegistry(), runtime = new McpRuntime(tools, env, cwd); t.after(() => runtime.close());
  await runtime.reload(); const ctx = { cwd, env, signal: new AbortController().signal, confirm: async () => true };
  const snapshot = async () => {
    const result = normalizeMcpToolResult(await tools.get("mcp__fixture__snapshot")!.handler({}, ctx)); assert.notEqual(result.isError, true);
    return JSON.parse(textFromMcpToolResult(result));
  };
  const first = await snapshot(); assert.equal(first.capability, true); assert.equal(first.roots.length, 1);
  assert.deepEqual(await runtime.setRoots([extra]), []);
  const second = await snapshot(); assert.equal(second.changed, 1); assert.deepEqual(second.roots.map((row: { uri: string }) => row.uri), [pathToFileURL(cwd).href, pathToFileURL(extra).href]);
  await runtime.setRoots([extra, extra]); assert.equal((await snapshot()).changed, 1);
  await assert.rejects(runtime.setRoots([join(cwd, "missing")])); assert.equal((await snapshot()).roots.length, 2);
  await runtime.setRoots([]); const last = await snapshot(); assert.equal(last.changed, 2); assert.equal(last.roots.length, 1);
  const worker = await prepareAgentRuntime({ mcpServers: { worker: { command: process.execPath, args: [script] } } }, "roots-worker",
    buildConfig({ cwd, env, model: "fixture/model" }), tools.scoped({}), [], { ...ctx, fsRoots: [extra] });
  t.after(() => worker.close());
  const workerResult = normalizeMcpToolResult(await worker.tools.get("mcp__worker__snapshot")!.handler({}, ctx));
  assert.notEqual(workerResult.isError, true);
  const workerRoots = JSON.parse(textFromMcpToolResult(workerResult)).roots;
  assert.deepEqual(workerRoots.map((row: { uri: string }) => row.uri), [pathToFileURL(cwd).href, pathToFileURL(extra).href]);
  assert.equal((await snapshot()).roots.length, 1);
  assert.equal(tools.get("mcp__worker__snapshot"), undefined);
  const inherited = await prepareAgentRuntime({}, "inherited", buildConfig({ cwd, env, model: "fixture/model" }), tools.scoped({}), [], ctx,
    { inheritedMcp: runtime.configurations() });
  const sibling = await prepareAgentRuntime({}, "sibling", buildConfig({ cwd, env, model: "fixture/model" }), tools.scoped({}), [], ctx,
    { inheritedMcp: runtime.configurations() });
  t.after(() => { inherited.close(); sibling.close(); });
  runtime.setChannel("fixture", "parent-channel-session", true);
  await snapshot(); assert.ok(runtimeEvents.drain("parent-channel-session").length > 0);
  await inherited.updateRoots([extra], ctx.signal);
  const isolatedResult = normalizeMcpToolResult(await inherited.tools.get("mcp__fixture__snapshot")!.handler({}, ctx));
  assert.equal(JSON.parse(textFromMcpToolResult(isolatedResult)).roots.length, 2);
  assert.deepEqual(runtimeEvents.drain("parent-channel-session"), []);
  const siblingResult = normalizeMcpToolResult(await sibling.tools.get("mcp__fixture__snapshot")!.handler({}, ctx));
  assert.equal(JSON.parse(textFromMcpToolResult(siblingResult)).roots.length, 1);
  assert.equal((await snapshot()).roots.length, 1);
  await inherited.updateRoots([], ctx.signal);
  const revoked = normalizeMcpToolResult(await inherited.tools.get("mcp__fixture__snapshot")!.handler({}, ctx));
  assert.equal(JSON.parse(textFromMcpToolResult(revoked)).roots.length, 1);
  assert.ok(tools.get("mcp__fixture__snapshot"));
  const failed = await prepareAgentRuntime({}, "failed-isolation", buildConfig({ cwd, env, model: "fixture/model" }), tools.scoped({}), [], ctx,
    { inheritedMcp: { fixture: { command: join(cwd, "missing-executable") } } });
  t.after(() => failed.close());
  const original = failed.tools.get("mcp__fixture__snapshot");
  await assert.rejects(failed.updateRoots([extra], ctx.signal), /isolare/);
  assert.equal(failed.tools.get("mcp__fixture__snapshot"), original);
  const preserved = normalizeMcpToolResult(await failed.tools.get("mcp__fixture__snapshot")!.handler({}, ctx));
  assert.equal(JSON.parse(textFromMcpToolResult(preserved)).roots.length, 1);
});
