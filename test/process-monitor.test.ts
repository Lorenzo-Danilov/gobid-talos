import { test } from "node:test";
import assert from "node:assert/strict";
import { BackgroundManager } from "../src/core/background.js";
import { createProcessMonitor } from "../src/tools/process-monitor.js";
import type { ToolContext } from "../src/core/types.js";
import { ProcessScreen } from "../src/tui/process-screen.js";
import type { TuiTheme } from "../src/tui/branding.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
const theme = new Proxy({}, { get: () => (s: string) => s }) as TuiTheme;
const context = { cwd: "/test", sessionId: "main", signal: new AbortController().signal, confirm: async () => false } as ToolContext;

test("process monitor exposes foreground and background snapshots, scoped and with bounded output", async () => {
  const manager = new BackgroundManager();
  const fg = manager.createTask("foreground", { sessionId: "main", cwd: "/test" });
  const bg = manager.createTask("background", { sessionId: "main" }); manager.markDetached(bg.id);
  manager.createTask("private sibling", { sessionId: "sibling" });
  manager.appendOutput(fg.id, "a".repeat(500));
  const tool = createProcessMonitor(manager);
  const result = await tool.handler({ max_chars: 100 }, context) as { structuredContent: { processes: { id: string; placement: string; output: string; outputTruncated: boolean }[] } };
  assert.equal(result.structuredContent.processes.length, 2);
  assert.deepEqual(result.structuredContent.processes.map(p => p.placement), ["foreground", "background"]);
  assert.equal(result.structuredContent.processes[0]?.output.length, 100);
  assert.equal(result.structuredContent.processes[0]?.outputTruncated, true);
  assert.equal(manager.get(fg.id)?.output.length, 500);
  const denied = await tool.handler({ id: "bg3" }, context) as { isError: boolean };
  assert.equal(denied.isError, true);
});
test("monitor waits locally for completion without killing or detaching the process", async () => {
  const manager = new BackgroundManager();
  const task = manager.createTask("check", { sessionId: "main" });
  setTimeout(() => { manager.appendOutput(task.id, "finished"); manager.finishTask(task.id, "done", 0); }, 10);
  const result = await createProcessMonitor(manager).handler({ id: task.id, wait_seconds: 1 }, context) as { output: string };
  assert.match(result.output, /finished/); assert.match(result.output, /"exitCode":0/);
  assert.equal(manager.get(task.id)?.detached, undefined);
});
test("process panel stays live and Ctrl+B detaches the selected command only", () => {
  const manager = new BackgroundManager();
  const a = manager.createTask("command a", { sessionId: "main" }), b = manager.createTask("command b", { sessionId: "main" });
  const detached: string[] = [];
  for (const task of [a, b]) manager.setForeground({ taskId: task.id, sessionId: "main", background: () => detached.push(task.id) });
  const screen = new ProcessScreen(manager, () => manager.snapshots("main"), () => theme, a.id);
  screen.key("", { name: "b", ctrl: true });
  assert.deepEqual(detached, [a.id]); assert.equal(manager.hasForeground("main"), true);
  manager.appendOutput(a.id, "LIVE-OUTPUT");
  for (const width of [28, 80, 160]) {
    const rows = screen.render(width, 24);
    assert.match(plainText(rows.join("\n")), /LIVE-OUTPUT/);
    assert.ok(rows.every(row => terminalWidth(row) < width));
  }
  manager.finishTask(a.id, "done", 0);
  assert.match(plainText(screen.render(80, 24).join("\n")), /Completato|Done/);
  assert.equal(screen.key("", { name: "escape" }), undefined);
  assert.equal(screen.key("", { name: "escape" }), "close");
});

test("process list filters, pages and opens live output with keyboard and pointer", () => {
  const manager = new BackgroundManager();
  const tasks = Array.from({ length: 24 }, (_, index) => manager.createTask(`task-${index}`, { cwd: "/workspace", sessionId: "main" }));
  const screen = new ProcessScreen(manager, () => manager.snapshots("main"), () => theme);
  for (const width of [24, 50, 80, 160]) {
    const frame = screen.render(width, 24);
    assert.equal(frame.length, 24);
    assert.ok(frame.every(row => terminalWidth(row) < width));
    for (const index of [1, 3, 21]) assert.match(plainText(frame[index]!), /─/);
  }
  screen.key("", { name: "home" });
  assert.match(plainText(screen.render(80, 24).join("\n")), /task-0/);
  screen.key("task-23", {});
  let frame = screen.render(80, 24);
  assert.match(plainText(frame.join("\n")), /task-23/);
  assert.doesNotMatch(plainText(frame.join("\n")), /task-22/);
  const y = frame.findIndex(row => plainText(row).includes("task-23") && !plainText(row).startsWith("  /"));
  assert.equal(screen.pointer(10, y, true), true);
  manager.appendOutput(tasks[23]!.id, Array.from({ length: 60 }, (_, i) => `output-${i}`).join("\n"));
  frame = screen.render(80, 24);
  assert.match(plainText(frame.join("\n")), /output-59/);
  screen.key("", { name: "home" });
  assert.match(plainText(screen.render(80, 24).join("\n")), /output-0/);
  assert.doesNotMatch(plainText(screen.render(80, 24).join("\n")), /output-59/);
  screen.key("", { name: "end" });
  manager.appendOutput(tasks[23]!.id, "\nNEW-LIVE-OUTPUT");
  assert.match(plainText(screen.render(80, 24).join("\n")), /NEW-LIVE-OUTPUT/);
  screen.key("", { name: "escape" });
  assert.doesNotMatch(plainText(screen.render(80, 24).join("\n")), /NEW-LIVE-OUTPUT/);
  screen.key("", { name: "u", ctrl: true });
  assert.match(plainText(screen.render(80, 24).join("\n")), /task-22/);
});
