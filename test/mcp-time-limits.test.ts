import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { McpClient } from "../src/mcp/client.js";
import { normalizeMcpConfig, type McpConnectionConfig } from "../src/mcp/config.js";
import { McpRuntime } from "../src/mcp/runtime.js";
import { ToolRegistry } from "../src/tools/registry.js";

const signal = new AbortController().signal;
function server(t: { after(fn: () => void): void }, waits: { readonly start?: number; readonly list?: number; readonly call?: number }) {
  const root = mkdtempSync(join(tmpdir(), "talos-time-limits-")), path = join(root, "server.mjs");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(path, `import { createInterface } from 'node:readline';
const send = x => process.stdout.write(JSON.stringify({jsonrpc:'2.0',...x})+'\\n');
createInterface({input:process.stdin}).on('line', line=>{ const m=JSON.parse(line); if(m.id===undefined)return; const done=(result,wait=0)=>setTimeout(()=>send({id:m.id,result}),wait);
if(m.method==='initialize')return done({protocolVersion:'2025-11-25',capabilities:{tools:{}}},${waits.start ?? 0});
if(m.method==='tools/list')return done({tools:[{name:'work',inputSchema:{type:'object'}}]},${waits.list ?? 0});
let step=0; const token=m.params._meta?.progressToken; const timer=setInterval(()=>send({method:'notifications/progress',params:{progressToken:token,progress:++step}}),50);
setTimeout(()=>{clearInterval(timer);done({content:[{type:'text',text:'worked'}]});},${waits.call ?? 0});});`);
  const env = { ...process.env, TALOS_CONFIG_DIR: root };
  const config = (over: Partial<McpConnectionConfig>) => normalizeMcpConfig({ command: process.execPath, args: [path], ...over });
  const client = (over: Partial<McpConnectionConfig>) => { const made = new McpClient(config(over), env, root); t.after(() => made.close()); return made; };
  return { root, env, config, client };
}

test("the limits are read in milliseconds, also with the names other tools use", () => {
  const limits = (item: Record<string, unknown>) => { const { startupTimeout, timeout } = normalizeMcpConfig({ command: "node", ...item }); return [startupTimeout, timeout]; };
  assert.deepEqual(limits({}), [undefined, undefined]);
  assert.deepEqual(limits({ startupTimeout: 30_000, timeout: 600_000 }), [30_000, 600_000]);
  assert.deepEqual(limits({ startup_timeout_sec: 20, tool_timeout_sec: 90 }), [20_000, 90_000]);
  assert.deepEqual(limits({ timeout: 1, startupTimeout: 1e12 }), [86_400_000, 100]);
  assert.deepEqual(normalizeMcpConfig(normalizeMcpConfig({ url: "https://mcp.example/mcp", timeout: 5000 })).timeout, 5000);
  for (const wrong of [0, -1, "5", Number.NaN]) assert.throws(() => limits({ timeout: wrong }), /timeout/);
});

test("a server slower than its start limit is refused, a longer limit lets it in", async t => {
  const slow = server(t, { start: 400, list: 400 });
  await assert.rejects(slow.client({ startupTimeout: 150 }).connect(), /scaduta/);
  assert.equal((await slow.client({ startupTimeout: 5000 }).connect()).length, 1);
  await assert.rejects(server(t, { list: 600 }).client({ startupTimeout: 250 }).connect(), /scaduta/);
});

test("a call ends at its limit even while progress arrives", async t => {
  const busy = server(t, { call: 900 }), short = busy.client({ timeout: 250 }), long = busy.client({ timeout: 5000 });
  await short.connect(); await long.connect();
  await assert.rejects(short.call("work", {}, signal), /scaduta/);
  assert.match(JSON.stringify(await long.call("work", {}, signal)), /worked/);
});

test("the reason names the setting to change", async t => {
  const slow = server(t, { start: 600 }), runtime = new McpRuntime(new ToolRegistry(), slow.env, slow.root, () => ({ lab: slow.config({ startupTimeout: 200 }) }));
  t.after(() => runtime.close());
  await runtime.reload();
  assert.match(runtime.errors.get("lab")!, /0\.2 secondi.*startupTimeout/);
});
