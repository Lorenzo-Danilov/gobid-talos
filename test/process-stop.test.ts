import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { tmpdir } from "node:os";
import { BackgroundManager, backgroundManager } from "../src/core/background.js";
import { createProcessStop, processStopTool } from "../src/tools/process-stop.js";
import { bashTool, bashOutputTool } from "../src/tools/builtin.js";
import { createToolRegistry } from "../src/core/bootstrap.js";
import { guardPermissionMode } from "../src/core/permission-policy.js";
import { normalizeMcpToolResult, textFromMcpToolResult } from "../src/mcp/protocol.js";
import type { ToolContext } from "../src/core/types.js";

const context = (sessionId = "stop-test"): ToolContext => ({ cwd: tmpdir(), sessionId,
  signal: new AbortController().signal, confirm: async () => true });

test("process stop is discoverable with shell tools and denied in plan mode", () => {
  const tools = createToolRegistry({ TALOS_NO_GLOBAL_CONFIG: "1" });
  assert.ok(tools.get("process_stop")?.capabilities?.includes("process.stop"));
  assert.ok(tools.get("process_monitor")?.continuations?.includes("process_stop"));
  assert.throws(() => guardPermissionMode("plan", { type: "tool_call", id: "stop", name: "process_stop", input: { id: "shell1" } }), /Plan/);
});

test("stopping is scoped, gated, cancellable and idempotent", async () => {
  const manager = new BackgroundManager(), task = manager.createTask("test shell", { sessionId: "owner" });
  let killed = 0, asked = 0;
  manager.setChild(task.id, { kill() { killed++; return true; } } as unknown as ChildProcess);
  const tool = createProcessStop(manager);
  const owner = { ...context("owner"), confirm: async () => { asked++; return false; } };
  for (const ctx of [context("sibling"), { ...context(), sessionId: undefined }]) {
    const result = normalizeMcpToolResult(await tool.handler({ id: task.id }, ctx)); assert.equal(result.isError, true);
  }
  assert.equal(normalizeMcpToolResult(await tool.handler({ id: task.id }, owner)).isError, true);
  assert.equal(asked, 1); assert.equal(killed, 0); assert.equal(task.status, "running");
  const controller = new AbortController();
  await assert.rejects(async () => tool.handler({ id: task.id }, { ...context("owner"), signal: controller.signal,
    confirm: async () => { controller.abort(); return true; } }));
  assert.equal(killed, 0);
  await tool.handler({ id: "bg1" }, context("owner")); assert.equal(killed, 1); assert.equal(task.status, "killed");
  await tool.handler({ id: task.id }, context("owner")); assert.equal(killed, 1);
});

test("process stop terminates a real foreground shell and releases its pending result", async () => {
  const ctx = context("foreground-stop");
  const pending = bashTool.handler({ command: 'node -e "setInterval(()=>{},1000)"', timeout_seconds: 10 }, ctx);
  let task = backgroundManager.snapshots(ctx.sessionId)[0];
  try {
    for (let n = 0; n < 200 && !task; n++) { await delay(10); task = backgroundManager.snapshots(ctx.sessionId)[0]; }
    assert.ok(task);
    const result = normalizeMcpToolResult(await processStopTool.handler({ id: task.id }, ctx));
    assert.notEqual(result.isError, true);
    const foreground = normalizeMcpToolResult(await pending);
    assert.equal(foreground.isError, true); assert.match(textFromMcpToolResult(foreground), /interrotta/);
    assert.equal(backgroundManager.hasForeground(ctx.sessionId), false);
    assert.equal(backgroundManager.get(task.id)?.status, "killed");
  } finally { if (task) backgroundManager.kill(task.id); await pending; }
});

test("legacy bash_output stop uses the same permission gate for background shells", async () => {
  const ctx = context("background-stop");
  const started = textFromMcpToolResult(normalizeMcpToolResult(await bashTool.handler({ command: 'node -e "setInterval(()=>{},1000)"', background: true, yield_time_ms: 0 }, ctx)));
  const id = /\[(shell\d+)\]/.exec(started)?.[1]; assert.ok(id);
  try {
    const denied = normalizeMcpToolResult(await bashOutputTool.handler({ id, kill: true }, { ...ctx, confirm: async () => false }));
    assert.equal(denied.isError, true); assert.equal(backgroundManager.get(id)?.status, "running");
    assert.match(textFromMcpToolResult(normalizeMcpToolResult(await bashOutputTool.handler({ id, kill: true }, ctx))), /terminato/);
    assert.equal(backgroundManager.get(id)?.status, "killed");
  } finally { backgroundManager.kill(id); }
});

test("new user steering yields the foreground shell so the model can stop it", async () => {
  let interrupted = false;
  const ctx = { ...context("steered-stop"), waitInterrupted: () => interrupted };
  const pending = bashTool.handler({ command: 'node -e "setInterval(()=>{},1000)"', timeout_seconds: 10 }, ctx);
  interrupted = true;
  let id: string | undefined;
  try {
    const yielded = textFromMcpToolResult(normalizeMcpToolResult(await pending));
    id = /\[(shell\d+)\]/.exec(yielded)?.[1]; assert.ok(id);
    assert.equal(backgroundManager.hasForeground(ctx.sessionId), false);
    assert.equal(backgroundManager.get(id)?.status, "running");
    assert.equal(backgroundManager.get(id)?.detached, true);
    await processStopTool.handler({ id }, ctx);
    assert.equal(backgroundManager.get(id)?.status, "killed");
  } finally { if (id) backgroundManager.kill(id); }
});

test("stopping a shell also stops its child process group", { skip: process.platform !== "linux" }, async () => {
  const manager = new BackgroundManager(), task = manager.createTask("child process", { sessionId: "group" });
  const child = spawn("sh", ["-c", "sleep 30 & echo $!; wait"], { detached: true, stdio: ["ignore", "pipe", "ignore"] });
  manager.setChild(task.id, child, true);
  const exited = new Promise<void>(resolve => child.once("close", () => resolve()));
  try {
    const pid = await new Promise<number>(resolve => child.stdout!.once("data", data => resolve(Number(String(data).trim()))));
    assert.ok(pid > 0);
    await createProcessStop(manager).handler({ id: task.id }, context("group"));
    await exited;
    const { readFile } = await import("node:fs/promises");
    let running = true;
    for (let n = 0; n < 100 && running; n++) {
      try { running = !/\) Z /.test(await readFile(`/proc/${pid}/stat`, "utf8")); }
      catch { running = false; }
      if (running) await delay(10);
    }
    assert.equal(running, false);
  } finally { try { process.kill(-child.pid!, "SIGKILL"); } catch {} }
});
