import { test } from "node:test";
import assert from "node:assert/strict";
import { BottomInput } from "../src/tui/bottom-input.js";
import { RUNTIME_EVENT_WAKE } from "../src/core/runtime-events.js";

test("a submitted prompt is queued before detaching foreground commands; slash commands and internal wakes do not detach", async () => {
  let tasks = [{ id: "shell-a", command: "long command" }];
  const detached: string[] = [];
  const input = new BottomInput({ promptText: () => ">", footerLines: () => [], completion: () => null, hint: () => "",
    onSubmit: async () => {}, onQuit: () => {}, foregroundProcesses: () => tasks,
    onDetachProcess: id => { assert.equal(probe.queue.length, 1); detached.push(id); tasks = []; } });
  const probe = input as unknown as { active: boolean; running: boolean; render(): void;
    dispatch(line: string): void; queue: { length: number } };
  probe.active = true; probe.running = true; probe.render = () => {};
  probe.dispatch("nuovo prompt"); assert.deepEqual(detached, ["shell-a"]);
  probe.dispatch("altro prompt"); assert.deepEqual(detached, ["shell-a"]);
  tasks = [{ id: "shell-b", command: "other command" }];
  probe.dispatch(RUNTIME_EVENT_WAKE); probe.dispatch("/help");
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(detached, ["shell-a"]);
  probe.active = false;
});

test("failure to queue a prompt preserves the draft and leaves the command in foreground", () => {
  let detached = false;
  const input = new BottomInput({ promptText: () => ">", footerLines: () => [], completion: () => null, hint: () => "",
    onSubmit: async () => {}, onQuit: () => {}, prepareQueuedInput: () => { throw new Error("attachment unavailable"); },
    foregroundProcesses: () => [{ id: "shell", command: "long command" }], onDetachProcess: () => { detached = true; } });
  const probe = input as unknown as { active: boolean; running: boolean; buffer: string; render(): void; dispatch(text: string): void; reportFailure(text: string): void };
  probe.active = true; probe.running = true; probe.render = () => {}; probe.reportFailure = () => {};
  probe.dispatch("prompt con allegato");
  assert.equal(detached, false); assert.equal(probe.buffer, "prompt con allegato");
  probe.active = false;
});
