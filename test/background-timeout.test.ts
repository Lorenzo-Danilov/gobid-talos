import { test } from "node:test";
import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BackgroundManager, backgroundManager, DEFAULT_BACKGROUND_TIMEOUT_MS, parseBackgroundDuration } from "../src/core/background.js";
import { backgroundCompletionContext } from "../src/core/background-events.js";
import { bashTool, bashOutputTool } from "../src/tools/builtin.js";
import { normalizeMcpToolResult, textFromMcpToolResult } from "../src/mcp/protocol.js";
import type { ToolContext, CompletionRequest } from "../src/core/types.js";
import { buildConfig } from "../src/core/config.js";
import { createToolRegistry } from "../src/core/bootstrap.js";
import { runTurn } from "../src/core/agent.js";
import { Session } from "../src/core/session.js";
import { ProcessScreen } from "../src/tui/process-screen.js";
import type { TuiTheme } from "../src/tui/branding.js";
import { backgroundNotice, backgroundNoticeText } from "../src/tui/background-notice.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
import { getLanguage, setLanguage } from "../src/tui/i18n.js";

const theme = new Proxy({}, { get: () => (text: string) => text }) as TuiTheme;
const context = (sessionId = "timeout-test"): ToolContext => ({ cwd: tmpdir(), sessionId, signal: new AbortController().signal, confirm: async () => true });
const tracked = (manager: BackgroundManager, session = "main") => {
  const task = manager.createTask("command", { sessionId: session });
  const child = { exitCode: null as number | null, kill() { this.exitCode = 0; return true; } };
  manager.setChild(task.id, child as unknown as ChildProcess); return task;
};

test("background defaults to 30 minutes and parses explicit duration units without affecting foreground", () => {
  const manager = new BackgroundManager(), task = tracked(manager);
  assert.equal(task.deadlineAt, undefined); manager.markDetached(task.id);
  assert.equal(task.backgroundTimeoutMs, 1800000); assert.equal(DEFAULT_BACKGROUND_TIMEOUT_MS, 1800000);
  assert.equal(task.deadlineAt! - task.backgroundStartedAt!, 1800000);
  assert.equal(parseBackgroundDuration("30"), 1800000); assert.equal(parseBackgroundDuration("2h"), 7200000); assert.equal(parseBackgroundDuration("90s"), 90000); assert.equal(parseBackgroundDuration("0"), 0);
  for (const value of ["-1m", "25h", "NaN", "30x", ""]) assert.equal(parseBackgroundDuration(value), undefined);
  manager.kill(task.id);
});

test("background timeout has its own termination reason and delivers one scoped completion", async () => {
  const manager = new BackgroundManager(), task = tracked(manager, "one"), sibling = tracked(manager, "two");
  manager.markDetached(task.id, 20); let completed = 0; manager.onFinish(() => completed++);
  await delay(40);
  assert.equal(task.status, "killed"); assert.equal(task.terminationReason, "timeout"); assert.equal(task.timeoutPhase, "background"); assert.equal(completed, 1);
  assert.deepEqual(manager.drainCompletions("two"), []);
  const notifications = manager.drainCompletions("one"); assert.equal(notifications.length, 1); assert.equal(notifications[0]?.terminationReason, "timeout");
  assert.deepEqual(manager.drainCompletions("one"), []); assert.match(backgroundCompletionContext(notifications), /timeout/);
  assert.equal(sibling.status, "running"); manager.kill(sibling.id);
});

test("extending a deadline replaces the old timer; disabling the limit does not restart a completed process", async () => {
  const manager = new BackgroundManager(), task = tracked(manager); manager.markDetached(task.id, 30);
  assert.equal(manager.setBackgroundTimeout(task.id, 100), true); await delay(45); assert.equal(task.status, "running");
  assert.equal(manager.setBackgroundTimeout(task.id, 0), true); assert.equal(task.deadlineAt, undefined); await delay(75); assert.equal(task.status, "running");
  manager.kill(task.id); assert.equal(task.terminationReason, "user"); assert.equal(manager.setBackgroundTimeout(task.id, 500), false);
});

test("real background commands honor configurable limits and expose timeout separately from wait timeout", async t => {
  const ctx = context("real-timeout");
  const started = normalizeMcpToolResult(await bashTool.handler({ command: 'node -e "setInterval(()=>{},1000)"', description: "Download assets", background: true, yield_time_ms: 0, background_timeout_seconds: 0.15 }, ctx));
  const id = /\[(shell\d+)\]/.exec(textFromMcpToolResult(started))?.[1]; assert.ok(id); t.after(() => { backgroundManager.kill(id); });
  await backgroundManager.waitForTask(id, ctx.signal, { timeoutMs: 3000 });
  const task = backgroundManager.get(id)!; assert.equal(task.description, "Download assets"); assert.equal(task.status, "killed"); assert.equal(task.terminationReason, "timeout");
  if (task.pid && process.platform !== "win32") {
    const deadline = Date.now() + 2000; let alive = true;
    while (alive && Date.now() < deadline) { try { process.kill(task.pid, 0); await delay(20); } catch { alive = false; } }
    assert.equal(alive, false, "the timed-out shell must actually terminate");
  }
  const polled = normalizeMcpToolResult(await bashOutputTool.handler({ id, wait: false }, ctx)); assert.equal(polled.isError, true); assert.match(textFromMcpToolResult(polled), /limite di tempo in background/);
});

test("Ctrl+B installs a background deadline and releases the foreground timeout", async t => {
  const ctx = context("detach-timeout");
  const pending = bashTool.handler({ command: 'node -e "setInterval(()=>{},1000)"', timeout_seconds: 1, background_timeout_seconds: 0 }, ctx);
  const detach = setInterval(() => { if (backgroundManager.hasForeground(ctx.sessionId)) { backgroundManager.requestBackground(ctx.sessionId); clearInterval(detach); } }, 10);
  const result = normalizeMcpToolResult(await pending), id = /\[(shell\d+)\]/.exec(textFromMcpToolResult(result))?.[1];
  clearInterval(detach); assert.ok(id); t.after(() => { backgroundManager.kill(id); });
  assert.equal(backgroundManager.get(id)?.backgroundTimeoutMs, 0); await delay(1050); assert.equal(backgroundManager.get(id)?.status, "running");
  const denied = normalizeMcpToolResult(await bashOutputTool.handler({ id, wait: false, background_timeout_seconds: 60 }, { ...ctx, confirm: async () => false }));
  assert.equal(denied.isError, true); assert.equal(backgroundManager.get(id)?.backgroundTimeoutMs, 0);
  await bashOutputTool.handler({ id, background_timeout_seconds: 3600 }, ctx); assert.equal(backgroundManager.get(id)?.backgroundTimeoutMs, 3600000);
});

test("background notices distinguish completion, failure, timeout and user stop, and fit compact widths", () => {
  const language = getLanguage(); setLanguage("en");
  try {
    const manager = new BackgroundManager(), task = tracked(manager);
    manager.markDetached(task.id); manager.finishTask(task.id, "done", 0);
    assert.match(backgroundNoticeText(task), /completed \(exit code 0\)/);
    assert.match(backgroundNotice(task, theme, 80).join(""), /38;2;75;155;245/);
    const timeout = { ...task, status: "killed" as const, terminationReason: "timeout" as const, description: "Download ONNX " + "assets ".repeat(40) };
    assert.match(backgroundNoticeText(timeout), /background time limit \(30 min\)/);
    assert.match(backgroundNoticeText({ ...task, status: "failed", exitCode: 7 }), /failed.*7/);
    assert.match(backgroundNoticeText({ ...task, status: "killed", terminationReason: "user" }), /stopped by the user/);
    for (const width of [24, 60, 140]) {
      const rows = backgroundNotice(timeout, theme, width); assert.ok(rows.every(row => terminalWidth(row) < width)); assert.match(rows.join(""), /talos-process:/);
    }
  } finally { setLanguage(language); }
});

test("process monitor edits total background limit without stealing list search", () => {
  const manager = new BackgroundManager(), task = tracked(manager); manager.markDetached(task.id);
  const list = new ProcessScreen(manager, () => manager.snapshots(), () => theme); list.key("task", {}); assert.match(plainText(list.render(90, 24).join("\n")), /task/);
  const screen = new ProcessScreen(manager, () => manager.snapshots(), () => theme, task.id);
  screen.key("t", { name: "t" }); for (let n = 0; n < 3; n++) screen.key("", { name: "backspace" }); screen.key("2h", {}); screen.key("", { name: "return" });
  assert.equal(task.backgroundTimeoutMs, 7200000); assert.match(plainText(screen.render(90, 24).join("\n")), /120m/); manager.kill(task.id);
});

test("the model receives scoped completion events at the next safe boundary without fake user messages", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "talos-bg-event-"));
  const env = { TALOS_CONFIG_DIR: join(cwd, "config"), TALOS_NO_GLOBAL_CONFIG: "1", TALOS_NO_SKILLS: "1", TALOS_COMPACTION: "0" };
  const config = buildConfig({ cwd, env }), session = Session.create(config.sessionDir), tools = createToolRegistry(env);
  const task = backgroundManager.createTask("download", { sessionId: session.id, description: "Download model weights" }); backgroundManager.markDetached(task.id); backgroundManager.finishTask(task.id, "killed", undefined, "timeout");
  const sibling = backgroundManager.createTask("sibling-secret-task", { sessionId: "sibling" }); backgroundManager.markDetached(sibling.id); backgroundManager.finishTask(sibling.id, "done", 0);
  let requests = 0;
  await runTurn({ config, session, tools, env, confirm: async () => true, provider: { id: "test", models: [], complete: async (request: CompletionRequest) => {
    requests++; const payload = JSON.stringify(request); assert.match(payload, /TALOS_BACKGROUND_EVENTS/); assert.match(payload, /Download model weights/); assert.doesNotMatch(payload, /sibling-secret-task/);
    return { text: "Il download è stato interrotto per timeout.", stopReason: "end", toolCalls: [] };
  } } }, "Controlla il download", () => {}, new AbortController().signal);
  assert.equal(requests, 1); assert.equal(session.history().filter(message => message.role === "user").length, 1); assert.equal(backgroundManager.drainCompletions("sibling").length, 1);
});
