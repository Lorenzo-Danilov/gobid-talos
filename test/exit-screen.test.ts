import { test } from "node:test";
import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { ExitScreen, type ExitResource } from "../src/tui/exit-screen.js";
import { BottomInput } from "../src/tui/bottom-input.js";
import { BackgroundManager } from "../src/core/background.js";
import { stopExitWork } from "../src/core/exit-work.js";
import { ProcessScreen } from "../src/tui/process-screen.js";
import type { TuiTheme } from "../src/tui/branding.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
import { liveCommandAllowed } from "../src/tui/live-command.js";
import type { PromptQueue } from "../src/tui/prompt-queue.js";
import { kingdomLive } from "../src/gobidgroup/kingdom-live.js";
import { createUserInbox } from "../src/core/user-inbox.js";

const theme = new Proxy({}, { get: () => (text: string) => text }) as TuiTheme;
const settle = () => new Promise<void>(resolve => setImmediate(resolve));
function fixture() {
  let resources: ExitResource[] = [{ id: "shell1", label: "Download pesi 日本語", kind: "shell" },
    { id: "reviewer", label: "Review", kind: "agent" }];
  let cancelled = 0, stopped = 0, managed = 0;
  const screen = new ExitScreen({ theme: () => theme, resources: () => resources,
    cancel: () => { cancelled++; }, stopAndExit: async () => { stopped++; },
    manage: () => { managed++; return { render: () => ["shell manager"], key: () => "close", scroll: () => {} }; } });
  return { screen, counts: () => ({ cancelled, stopped, managed }), finish: () => { resources = []; } };
}

test("exit panel lists live work, fits narrow viewports and cancellation never stops it", () => {
  const f = fixture();
  for (const width of [24, 48, 120]) for (const height of [16, 24, 45]) {
    const lines = f.screen.render(width, height);
    assert.equal(lines.length, height);
    assert.ok(lines.every(line => terminalWidth(line) < width));
    if (width > 48) { assert.match(plainText(lines.join("\n")), /● Download pesi/); assert.doesNotMatch(plainText(lines.join("\n")), /shell1/); }
  }
  f.finish(); assert.doesNotMatch(plainText(f.screen.render(100, 24).join("\n")), /Download pesi|reviewer/);
  assert.equal(f.screen.key("", { name: "escape" }), "close");
  assert.deepEqual(f.counts(), { cancelled: 1, stopped: 0, managed: 0 });
});

test("exit options support management, return, hover and an explicit stop choice", async () => {
  const f = fixture();
  f.screen.key("2", {}); assert.match(f.screen.render(80, 24)[0]!, /manager/);
  f.screen.key("", { name: "escape" }); assert.match(f.screen.render(80, 24)[0]!, /quit/);
  f.screen.pointer(5, 19, false); assert.equal(f.counts().stopped, 0);
  f.screen.key("1", {}); f.screen.key("1", {}); await settle();
  assert.deepEqual(f.counts(), { cancelled: 0, stopped: 1, managed: 1 });
  const mouse = fixture(); mouse.screen.render(80, 24); mouse.screen.pointer(5, 19, true);
  assert.equal(mouse.counts().cancelled, 1);
});

test("quit waits for a single decision, keeps the draft on cancellation, and does not abort ongoing work", async () => {
  let decide!: (ok: boolean) => void, asked = 0, exited = 0;
  const controller = new AbortController();
  const input = new BottomInput({ promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null,
    onSubmit: async () => {}, onQuit: () => { exited++; },
    beforeQuit: () => { asked++; return new Promise(resolve => { decide = resolve; }); } });
  const p = input as unknown as { active: boolean; buffer: string; cursor: number; running: boolean; runAbort: AbortController; render(): void };
  p.active = true; p.buffer = "bozza"; p.cursor = 5; p.running = true; p.runAbort = controller; p.render = () => {};
  input.requestQuit(); input.requestQuit(); await settle();
  assert.equal(asked, 1); assert.equal(exited, 0); assert.equal(controller.signal.aborted, false);
  decide(false); await settle();
  assert.equal(p.buffer, "bozza"); assert.equal(p.active, true); assert.equal(exited, 0);
  input.requestQuit(); await settle(); decide(true); await settle();
  assert.equal(exited, 1); assert.equal(controller.signal.aborted, true); assert.equal(p.active, false);
  assert.equal(liveCommandAllowed("/quit"), true); assert.equal(liveCommandAllowed("/exit"), true);
});

test("confirmed exit stops foreground, background and worker shells before final teardown", async () => {
  const manager = new BackgroundManager(); let killed = 0; const order: string[] = [];
  const add = (session: string) => {
    const task = manager.createTask("job", { sessionId: session });
    manager.setChild(task.id, { kill() { killed++; return true; } } as unknown as ChildProcess);
    return task;
  };
  const foreground = add("main"), background = add("worker"); manager.markDetached(background.id);
  const done = manager.createTask("finished"); manager.finishTask(done.id, "done", 0);
  await stopExitWork(manager, () => { order.push("agents"); }, () => { order.push("turn"); });
  assert.deepEqual(order, ["turn", "agents"]); assert.equal(killed, 2);
  assert.equal(foreground.status, "killed"); assert.equal(background.status, "killed"); assert.equal(done.status, "done");
});

test("queued and remote input do not start new work while exit awaits a decision", async () => {
  let decide!: (ok: boolean) => void;
  const sent: string[] = [];
  const input = new BottomInput({ promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null,
    onSubmit: async line => { sent.push(line); }, onQuit: () => {},
    beforeQuit: () => new Promise(resolve => { decide = resolve; }) });
  const p = input as unknown as { active: boolean; queue: PromptQueue; render(): void; startNextQueued(): void };
  p.active = true; p.render = () => {};
  p.queue.add("queued request");
  input.requestQuit(); await settle(); p.startNextQueued();
  assert.equal(input.submitExternal("remote request"), false); assert.deepEqual(sent, []);
  decide(false); await settle(); await settle(); assert.deepEqual(sent, ["queued request"]);
});

test("exit resources count working sub agents and release their controllers", () => {
  let closed = 0;
  try {
    kingdomLive.register("exit-test", "worker", createUserInbox(), Date.now(), { close: () => { closed++; } });
    assert.ok(kingdomLive.activeWorkers().some(worker => worker.kingdomId === "exit-test"));
    kingdomLive.setActive("exit-test", "worker", false);
    assert.ok(!kingdomLive.activeWorkers().some(worker => worker.kingdomId === "exit-test"));
    kingdomLive.clearAll(); assert.equal(closed, 1);
  } finally { kingdomLive.clear("exit-test"); }
});

test("shell manager can stop a selected shell from the exit panel", () => {
  const manager = new BackgroundManager(), task = manager.createTask("long command");
  manager.setChild(task.id, { kill() { return true; } } as unknown as ChildProcess);
  const screen = new ProcessScreen(manager, () => manager.snapshots(), () => theme, task.id);
  assert.match(plainText(screen.render(120, 24).join("\n")), /Ctrl\+K/);
  screen.key("", { name: "k", ctrl: true }); assert.equal(task.status, "killed");
});

test("exit exposes a separate explicit choice to leave unreachable remote tasks running", async () => {
  let stopped = 0, left = 0;
  const screen = new ExitScreen({ theme: () => theme, resources: () => [{ id: "remote", label: "Disconnected task", kind: "mcp" }], manage: () => ({ render: () => [], key: () => "close", scroll: () => {} }), cancel: () => {}, stopAndExit: async () => { stopped++; }, leaveAndExit: async () => { left++; } });
  assert.match(screen.render(100, 24).map(plainText).join("\n"), /4\./);
  screen.key("4", {}); await settle(); assert.equal(left, 1); assert.equal(stopped, 0);
});
