import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { McpClient } from "../src/mcp/client.js";
import { McpTasks } from "../src/mcp/tasks.js";
import { ProgressRegistry, ProgressTracker, RenewableDeadline, progressDisplay, progressMaxMs, progressText } from "../src/mcp/progress.js";
import { mcpHeader, showMcpProgress } from "../src/tui/mcp-transcript.js";
import type { TuiTheme } from "../src/tui/branding.js";
import { plainText } from "../src/tui/terminal-text.js";

const pause = (ms: number) => new Promise<void>(resolve => { setTimeout(resolve, ms); });

function client(env: NodeJS.ProcessEnv = {}) {
  const root = mkdtempSync(join(tmpdir(), "talos-progress-")), path = join(root, "server.mjs");
  writeFileSync(path, `import { createInterface } from 'node:readline';
const send = x => process.stdout.write(JSON.stringify({jsonrpc:'2.0',...x})+'\\n');
createInterface({input:process.stdin}).on('line', line=>{ const m=JSON.parse(line), p=m.params||{};
if(m.id===undefined)return;
const done=result=>send({id:m.id,result});
if(m.method==='initialize')return done({protocolVersion:'2025-11-25',capabilities:{tools:{}}});
if(m.method==='tools/list')return done({tools:[{name:'work',inputSchema:{type:'object'}}]});
if(m.method==='tasks/get')return done({resultType:'complete',taskId:p.taskId,status:'completed',result:{content:[{type:'text',text:'Built'}]}});
const token=p._meta?.progressToken, tick=(progress,extra={})=>send({method:'notifications/progress',params:{progressToken:token,progress,...extra}});
tick(1,{total:4,message:'First \\x1b[31mstep'}); send({method:'notifications/progress',params:{progressToken:'someone-else',progress:99}});
if(p.arguments.slow){let step=1;const timer=setInterval(()=>{if(++step>8){clearInterval(timer);done({content:[]});}else tick(step);},100);return;}
if(p.arguments.task){done({resultType:'task',taskId:'job'});tick(3,{total:4});return;}
setTimeout(()=>tick(1,{total:4,message:'repeated'}),20); setTimeout(()=>tick(4,{total:4,message:'Last step'}),300); setTimeout(()=>done({content:[{type:'text',text:typeof token}]}),320);
});`);
  return new McpClient({ command: process.execPath, args: [path] }, { ...process.env, TALOS_CONFIG_DIR: root, ...env }, root);
}

test("a long call reports its own increasing progress as short clean lines", async () => {
  const server = client(), lines: string[] = [];
  try {
    await server.connect();
    const result = await server.call("work", {}, new AbortController().signal, undefined, undefined, text => lines.push(text));
    assert.match(JSON.stringify(result), /string/);
    assert.deepEqual(lines, ["25% · First step\n", "100% · Last step\n"]);
  } finally { server.close(); }
});

test("a background task keeps its progress after the call has returned", async () => {
  const server = client();
  try {
    await server.connect();
    await server.call("work", { task: true }, new AbortController().signal, undefined, "progress-owner");
    const until = Date.now() + 1500;
    while (server.tasks.list("progress-owner")[0]?.progress !== "75%" && Date.now() < until) await pause(10);
    assert.equal(server.tasks.list("progress-owner")[0]?.progress, "75%");
  } finally { server.close(); }
});

test("a foreground task shows each new status message once", async () => {
  const messages = ["Compiling", "Compiling", "Linking"], shown: string[] = [], lifetime = new AbortController();
  const manager = new McpTasks("fixture", async () => {
    const statusMessage = messages.shift();
    return statusMessage ? { resultType: "complete", taskId: "job", status: "working", statusMessage, pollIntervalMs: 1 } : { resultType: "complete", taskId: "job", status: "completed", result: { content: [] } };
  }, lifetime.signal, tmpdir());
  try { await manager.start({ taskId: "job" }, "owner", false, undefined, { show: text => shown.push(text) }); assert.deepEqual(shown, ["Compiling", "Linking"]); }
  finally { lifetime.abort(); }
});

test("progress extends the wait, silence and the total maximum end it", async () => {
  const alive = new RenewableDeadline(80, 5000);
  for (let turn = 0; turn < 5; turn++) { await pause(40); alive.renew(); }
  assert.equal(alive.signal.aborted, false); await pause(130); assert.equal(alive.signal.aborted, true);
  const capped = new RenewableDeadline(80, 150);
  for (let turn = 0; turn < 6; turn++) { await pause(40); capped.renew(); }
  assert.equal(capped.signal.aborted, true);
  const held = new RenewableDeadline(40, 5000), release = held.hold();
  await pause(90); assert.equal(held.signal.aborted, false); release(); await pause(90); assert.equal(held.signal.aborted, true);
  assert.equal(progressMaxMs({}), 30 * 60_000); assert.equal(progressMaxMs({ TALOS_MCP_PROGRESS_MAX_MINUTES: "5" }), 300_000); assert.equal(progressMaxMs({ TALOS_MCP_PROGRESS_MAX_MINUTES: "-1" }), 30 * 60_000);
});

test("a request stays open while progress arrives, but not past the maximum", async () => {
  const wait = async (env: NodeJS.ProcessEnv) => {
    const server = client(env);
    const inner = server as unknown as { progress: ProgressRegistry; request(method: string, params: unknown, signal: AbortSignal, timeout: number, tracker?: ProgressTracker): Promise<unknown> };
    try { await server.connect(); return await inner.request("tools/call", { name: "work", arguments: { slow: true } }, new AbortController().signal, 300, inner.progress.open()); } finally { server.close(); }
  };
  assert.deepEqual(await wait({}), { content: [] });
  await assert.rejects(wait({ TALOS_MCP_PROGRESS_MAX_MINUTES: "0.0075" }), /scaduta/);
});

test("closed trackers ignore late progress and fast updates are thinned out", async () => {
  const registry = new ProgressRegistry(), tracker = registry.open(), seen: string[] = [], shown: string[] = [];
  tracker.subscribe(progress => seen.push(progressText(progress)));
  registry.receive({ progressToken: tracker.token, progress: 3 }); registry.receive({ progressToken: tracker.token, progress: Number.NaN });
  tracker.close(); registry.receive({ progressToken: tracker.token, progress: 4 });
  assert.deepEqual(seen, ["3"]);
  const display = progressDisplay(text => shown.push(text), 40);
  for (let step = 0; step < 20; step++) display.update(String(step));
  await pause(80); display.update("end"); display.close();
  assert.deepEqual(shown, ["0\n", "19\n", "end\n"]);
});

test("the MCP row shows the latest progress and leaves a reused row alone", () => {
  const theme = new Proxy({}, { get: () => (text: string) => text }) as TuiTheme, header = mcpHeader("running", theme, 80), log = [header];
  const rows = { getLogLine: (index: number) => log[index], setLogLine: (index: number, text: string) => { log[index] = text; } };
  const card = showMcpProgress(rows, { index: 0, end: 1, header }, "10%\n40% · Indexing\n", theme, 80);
  assert.match(plainText(log[0]!), /40% · Indexing/); assert.equal(card.header, log[0]);
  log[0] = "another row"; showMcpProgress(rows, card, "50%\n", theme, 80); assert.equal(log[0], "another row");
});
