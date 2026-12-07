import test from "node:test";
import assert from "node:assert/strict";
import { bashTool, bashOutputTool } from "../src/tools/builtin.js";
import { backgroundManager } from "../src/core/background.js";
import { normalizeMcpToolResult, textFromMcpToolResult } from "../src/mcp/protocol.js";
import type { ToolContext } from "../src/core/types.js";
import { setTimeout as delay } from "node:timers/promises";

const context = (): ToolContext => ({ cwd: process.cwd(), signal: new AbortController().signal, confirm: async () => true });
const run = async (input: Record<string, unknown>, ctx = context()) => normalizeMcpToolResult(await bashTool.handler(input, ctx));

test("bash: fast background commands return their completed output without a poll", async () => {
  const result = await run({ command: "echo fast-check", background: true, yield_time_ms: 3000 });
  assert.match(textFromMcpToolResult(result), /fast-check/);
  assert.doesNotMatch(textFromMcpToolResult(result), /comando in background/);
  assert.notEqual(result.isError, true);
});

test("bash: completed background history retains output, not live shell or child processes", async t => {
  const shell = process.platform === "win32" ? "powershell" : "bash";
  const reportShell = shell === "powershell" ? "Write-Output shell-pid:$PID" : "echo shell-pid:$$";
  const command = `${reportShell}; node -e "console.log('child-pid:'+process.pid);setTimeout(function(){console.log('finished')},200)"`;
  const result = await run({ command, shell, background: true, yield_time_ms: 0 });
  const id = /\[(shell\d+)\]/.exec(textFromMcpToolResult(result))?.[1];
  assert.ok(id);
  t.after(() => { backgroundManager.kill(id); });
  const deadline = Date.now() + 15_000;
  while (backgroundManager.get(id)?.status === "running" && Date.now() < deadline) await delay(20);
  const task = backgroundManager.get(id);
  assert.equal(task?.status, "done");
  assert.equal(task.exitCode, 0);
  assert.match(task.output, /finished/);
  assert.ok(backgroundManager.list().some(entry => entry.id === id));
  assert.ok(!backgroundManager.running().some(entry => entry.id === id));
  for (const kind of ["shell", "child"]) {
    const match = new RegExp(`${kind}-pid:(\\d+)`).exec(task.output);
    assert.ok(match, `missing ${kind} PID: ${task.output}`);
    assert.throws(() => process.kill(Number(match[1]), 0), { code: "ESRCH" }, `${kind} should have exited`);
  }
});

test("bash: short failures retain error status, including background polling", async () => {
  const result = await run({ command: "echo failed-check; exit 7", background: true, yield_time_ms: 3000, shell: "bash" });
  assert.equal(result.isError, true);
  const task = backgroundManager.createTask("test failure");
  backgroundManager.finishTask(task.id, "failed", 7);
  const polled = normalizeMcpToolResult(await bashOutputTool.handler({ id: task.id }, context()));
  assert.equal(polled.isError, true);
  assert.match(textFromMcpToolResult(polled), /uscita 7/);
});

test("bash: simultaneous yields detach their own tasks and retain an explicit immediate mode", async t => {
  const command = 'node -e "setTimeout(function(){console.log(123)},2000)"';
  const results = await Promise.all([0, 40].map(yield_time_ms => run({ command, background: true, yield_time_ms })));
  const ids = results.map(result => /\[(shell\d+)\]/.exec(textFromMcpToolResult(result))?.[1]);
  t.after(() => { for (const id of ids) if (id) backgroundManager.kill(id); });
  assert.ok(ids.every(Boolean));
  assert.notEqual(ids[0], ids[1]);
  for (const id of ids) assert.equal(backgroundManager.get(id!)?.detached, true);
});

for (const yieldMs of [0, 3000]) test(`bash: background survives chat cancellation during yield ${yieldMs}`, async t => {
  const controller = new AbortController();
  const pending = run({ command: 'node -e "setTimeout(function(){console.log(12345)},250)"', background: true, yield_time_ms: yieldMs },
    { ...context(), signal: controller.signal });
  const timer = setTimeout(() => controller.abort(), 30);
  const result = await pending;
  const id = /\[(shell\d+)\]/.exec(textFromMcpToolResult(result))?.[1];
  assert.ok(id); t.after(() => { clearTimeout(timer); backgroundManager.kill(id); });
  await delay(70); assert.equal(controller.signal.aborted, true);
  const deadline = Date.now() + 5000;
  while (backgroundManager.get(id)?.status === "running" && Date.now() < deadline) await delay(20);
  assert.equal(backgroundManager.get(id)?.status, "done");
  assert.match(backgroundManager.get(id)?.output ?? '', /12345/);
});

test("bash: Windows callers can select PowerShell explicitly", { skip: process.platform !== "win32" }, async () => {
  const result = await run({ command: "Write-Output 'powershell-ok'", shell: "powershell" });
  assert.notEqual(result.isError, true);
  assert.match(textFromMcpToolResult(result), /powershell-ok/);
});

test("bash: il task in background ricorda cartella e sessione per l'host", async t => {
  const ctx = { ...context(), sessionId: "sessione-host" };
  const result = await run({ command: "sleep 2", background: true, yield_time_ms: 0 }, ctx);
  const id = /\[(shell\d+)\]/.exec(textFromMcpToolResult(result))?.[1];
  assert.ok(id);
  t.after(() => { backgroundManager.kill(id); });
  const task = backgroundManager.get(id);
  assert.equal(task?.cwd, process.cwd());
  assert.equal(task?.sessionId, "sessione-host");
  assert.ok(backgroundManager.running().some(entry => entry.id === id));
  assert.ok(backgroundManager.kill(id));
  assert.equal(backgroundManager.get(id)?.status, "killed");
});

test("long foreground commands move to background automatically without restarting or cancelling on chat abort",async t=>{
 const controller=new AbortController(),ctx={...context(),signal:controller.signal,env:{...process.env,TALOS_BASH_AUTO_BACKGROUND_MS:'25'}};
 const result=await run({command:'node -e "console.log(12345);setTimeout(()=>console.log(67890),250)"',timeout_seconds:3},ctx);
 const id=/\[(shell\d+)\]/.exec(textFromMcpToolResult(result))?.[1];assert.ok(id);t.after(()=>{backgroundManager.kill(id);});
 assert.notEqual(result.isError,true);assert.equal(backgroundManager.get(id)?.detached,true);
 controller.abort();await backgroundManager.waitForTask(id,new AbortController().signal,{timeoutMs:5000});
 const task=backgroundManager.get(id)!;assert.equal(task.status,'done');assert.match(task.output,/67890/);assert.equal((task.output.match(/12345/g)??[]).length,1);
});

test("automatic background keeps the original timeout deadline",async t=>{
 const ctx={...context(),env:{...process.env,TALOS_BASH_AUTO_BACKGROUND_MS:'25'}};
 const result=await run({command:'node -e "setInterval(()=>{},1000)"',timeout_seconds:1,background_timeout_seconds:0},ctx);
 const id=/\[(shell\d+)\]/.exec(textFromMcpToolResult(result))?.[1];assert.ok(id);t.after(()=>{backgroundManager.kill(id);});
 const task=backgroundManager.get(id)!;assert.ok(task.deadlineAt&&task.deadlineAt<=task.startedAt+1050);
 await backgroundManager.waitForTask(id,ctx.signal,{timeoutMs:4000});
 assert.equal(task.status,'killed');assert.equal(task.terminationReason,'timeout');
});

test("foreground timeout messages remain factual without instructions for user intervention",async()=>{
 const ctx={...context(),env:{...process.env,TALOS_BASH_AUTO_BACKGROUND_MS:'0'}};
 const result=await run({command:'node -e "setInterval(()=>{},1000)"',timeout_seconds:1},ctx);
 assert.equal(result.isError,true);assert.match(textFromMcpToolResult(result),/timeout/);assert.doesNotMatch(textFromMcpToolResult(result),/Ctrl\+B|premi|lascialo girare/);
});
