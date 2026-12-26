import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { normalizeMcpConfig } from "../src/mcp/config.js";
import { McpRuntime } from "../src/mcp/runtime.js";
import { backgroundAfterMs } from "../src/mcp/background-call.js";
import { runtimeEvents, type RuntimeEvent } from "../src/core/runtime-events.js";
import type { ToolContext } from "../src/core/types.js";
import { ToolRegistry } from "../src/tools/registry.js";

async function lab(t: { after(fn: () => void): void }, waitMs: number, over: Record<string, unknown> = {}, seconds = "0.2") {
  const root = mkdtempSync(join(tmpdir(), "talos-mcp-background-")), path = join(root, "server.mjs"), log = join(root, "calls.txt");
  writeFileSync(log, "");
  writeFileSync(path, `import { createInterface } from 'node:readline'; import { appendFileSync } from 'node:fs';
const send = x => process.stdout.write(JSON.stringify({jsonrpc:'2.0',...x})+'\\n');
createInterface({input:process.stdin}).on('line', line=>{ const m=JSON.parse(line); if(m.id===undefined)return; const done=(result,wait=0)=>setTimeout(()=>send({id:m.id,result}),wait);
if(m.method==='initialize')return done({protocolVersion:'2025-11-25',capabilities:{tools:{}}});
if(m.method==='tools/list')return done({tools:[{name:'work',inputSchema:{type:'object'}}]});
if(m.method==='tools/call'){appendFileSync(${JSON.stringify(log)},'x');done({content:[{type:'text',text:'worked'}]},${waitMs});}});`);
  const registry = new ToolRegistry(), env = { ...process.env, TALOS_CONFIG_DIR: root, TALOS_MCP_BACKGROUND_SECONDS: seconds };
  const runtime = new McpRuntime(registry, env, root, () => ({ lab: normalizeMcpConfig({ command: process.execPath, args: [path], ...over }) }));
  t.after(() => { runtime.close(); rmSync(root, { recursive: true, force: true }); });
  await runtime.reload();
  const session = "background-" + Math.random().toString(36).slice(2), abort = new AbortController();
  const call = async (extra: Partial<ToolContext> = {}) => JSON.stringify(await registry.get("mcp__lab__work")!.handler({}, { cwd: root, signal: abort.signal, sessionId: session, confirm: async () => true, ...extra } as unknown as ToolContext));
  return { runtime, session, abort, call };
}

function listen(t: { after(fn: () => void): void }, session: string) {
  const events: RuntimeEvent[] = [];
  t.after(runtimeEvents.subscribe(event => { if (event.sessionId === session) events.push(event); }));
  const next = async () => { for (let i = 0; i < 100 && !events.length; i++) await new Promise(resolve => setTimeout(resolve, 30)); return JSON.stringify(events); };
  return { events, next };
}

test("the wait is two minutes unless the user changes it or turns it off", () => {
  assert.deepEqual([{}, { TALOS_MCP_BACKGROUND_SECONDS: "5" }, { TALOS_MCP_BACKGROUND_SECONDS: "0" }, { TALOS_MCP_BACKGROUND_SECONDS: "x" }, { TALOS_MCP_TASK_BACKGROUND: "0" }].map(backgroundAfterMs), [120_000, 5000, undefined, 120_000, undefined]);
});

test("a slow call continues in background, survives the end of the turn and reports its result once", async t => {
  const { runtime, session, abort, call } = await lab(t, 900), heard = listen(t, session);
  const first = await call();
  assert.match(first, /continua in background come call-/);
  abort.abort();
  const [task] = runtime.tasks(session);
  assert.equal(task?.status, "working");
  assert.match(await heard.next(), /mcp_task.*completed.*worked/);
  assert.equal(heard.events.length, 1);
  assert.equal(runtime.tasks(session)[0]?.status, "completed");
  assert.match(runtime.taskResult("lab", task!.id, session).text, /worked/);
});

test("a quick call, a subagent and a host that cannot be woken wait for the answer", async t => {
  const quick = await lab(t, 20, {}, "2"), slow = await lab(t, 500);
  assert.match(await slow.call(), /worked/);
  listen(t, slow.session);
  assert.match(await quick.call(), /worked/);
  assert.match(await slow.call({ kingdom: { self: "helper" } } as unknown as Partial<ToolContext>), /worked/);
  assert.deepEqual(slow.runtime.tasks(slow.session), []);
});

test("stopping it cancels the request and says nothing more", async t => {
  const { runtime, session, call } = await lab(t, 800), heard = listen(t, session);
  await call();
  await runtime.cancelTask("lab", runtime.tasks(session)[0]!.id, session, new AbortController().signal);
  await new Promise(resolve => setTimeout(resolve, 900));
  assert.equal(runtime.tasks(session)[0]?.status, "cancelled");
  assert.deepEqual(heard.events, []);
});

test("a configured limit still ends the call and the failure is reported", async t => {
  const { runtime, session, call } = await lab(t, 3000, { timeout: 600 }), heard = listen(t, session);
  assert.match(await call(), /in background/);
  assert.match(await heard.next(), /failed.*scadut/);
  assert.equal(runtime.tasks(session)[0]?.status, "failed");
});
