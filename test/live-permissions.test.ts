import { test } from "node:test";
import assert from "node:assert/strict";
import { stdin, stdout } from "node:process";
import { selectOption } from "../src/tui/selector.js";
import { makeTheme } from "../src/tui/branding.js";
import { DEFAULT_UI } from "../src/core/config.js";
import { autoApproves, nextPermMode, type PermMode } from "../src/tui/perm-mode.js";
import { queuedConfirmation } from "../src/core/permission-queue.js";

test("Shift+Tab changes permissions while the selector owns input", async () => {
  const descriptors = [Object.getOwnPropertyDescriptor(stdin, "isTTY"), Object.getOwnPropertyDescriptor(stdout, "isTTY"), Object.getOwnPropertyDescriptor(stdin, "setRawMode")];
  Object.defineProperty(stdin, "isTTY", { configurable: true, value: true });
  Object.defineProperty(stdout, "isTTY", { configurable: true, value: true });
  Object.defineProperty(stdin, "setRawMode", { configurable: true, value: () => stdin });
  let mode: PermMode = "normal";
  let resumed = 0;
  let pending = false;
  try {
    const result = selectOption({ title: "permission", theme: makeTheme(DEFAULT_UI),
      options: [{ label: "yes", detail: "", value: true }], terminalColumns: () => 80,
      ctl: { pause() {}, resume() { resumed++; }, write() {}, setOverlay() {} },
      onCycleMode: () => {
        mode = nextPermMode(mode);
        return autoApproves(mode, "bash") ? { label: "auto", detail: "", value: true } : undefined;
      },
    });
    void result.then(() => { pending = true; });
    stdin.emit("data", Buffer.from("\x1b[Z"));
    await Promise.resolve();
    assert.equal(mode, "acceptEdits");
    assert.equal(pending, false, "acceptEdits must not approve bash");
    for (let i = 0; i < 4; i++) stdin.emit("data", Buffer.from("\x1b[Z"));
    assert.equal((await result)?.value, true);
    assert.equal(mode, "bypassPermissions");
    assert.equal(resumed, 1);
  } finally {
    for (const [i, target, key] of [[0, stdin, "isTTY"], [1, stdout, "isTTY"], [2, stdin, "setRawMode"]] as const) {
      const descriptor = descriptors[i];
      if (descriptor) Object.defineProperty(target, key, descriptor);
      else Reflect.deleteProperty(target, key);
    }
  }
});

test("queued actions read current permissions after grants and revocations", async () => {
  let mode: PermMode = "normal";
  const confirm = async (action: string) => autoApproves(mode, action);
  const signal = new AbortController().signal;
  assert.equal(await queuedConfirmation(confirm, "write_file", "", signal), false);
  mode = "acceptEdits";
  assert.equal(await queuedConfirmation(confirm, "write_file", "", signal), true);
  assert.equal(await queuedConfirmation(confirm, "bash", "", signal), false);
  mode = "auto";
  assert.equal(await queuedConfirmation(confirm, "bash", "", signal), false);
  mode = "bypassPermissions";
  assert.equal(await queuedConfirmation(confirm, "bash", "", signal), true);
  const queued = queuedConfirmation(confirm, "bash", "", signal);
  mode = "normal";
  assert.equal(await queued, false);
  assert.equal(await queuedConfirmation(confirm, "write_file", "", signal), false);
});


test("worker cancellation dismisses its permission selector and preserves the queued main permission", async () => {
  const overrides: [object, string, unknown][] = [[stdin, "isTTY", true], [stdout, "isTTY", true],
    [stdin, "setRawMode", () => stdin], [stdin, "resume", () => stdin]];
  const descriptors = overrides.map(([target, key]) => Object.getOwnPropertyDescriptor(target, key));
  const worker = new AbortController(), main = new AbortController();
  let opened = 0, resumed = 0;
  const baseline = stdin.listenerCount("data");
  const confirm = async (_action: string, _detail: string, signal?: AbortSignal) => {
    opened++;
    const selected = await selectOption({ signal, title: "permission", theme: makeTheme(DEFAULT_UI),
      options: [{ label: "yes", detail: "", value: true }], terminalColumns: () => 80,
      ctl: { pause() {}, resume() { resumed++; }, write() {}, setOverlay() {} } });
    return selected?.value === true;
  };
  for (const [target, key, value] of overrides) Object.defineProperty(target, key, { configurable: true, value });
  try {
    const first = queuedConfirmation(confirm, "worker", "", worker.signal);
    const second = queuedConfirmation(confirm, "main", "", main.signal);
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(opened, 1);
    worker.abort(); assert.equal(await first, false);
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(opened, 2); assert.equal(main.signal.aborted, false);
    stdin.emit("data", Buffer.from("\r"));
    assert.equal(await second, true); assert.equal(resumed, 2);
    assert.equal(stdin.listenerCount("data"), baseline);
  } finally {
    worker.abort(); main.abort();
    for (const [index, [target, key]] of overrides.entries()) {
      const descriptor = descriptors[index];
      if (descriptor) Object.defineProperty(target, key, descriptor); else Reflect.deleteProperty(target, key);
    }
  }
});


test("a stopped permission waiter returns without cancelling the current prompt or overtaking it", async () => {
  const worker = new AbortController(), main = new AbortController();
  let release!: (value: boolean) => void;
  let opened = 0;
  const confirm = async () => { opened++; return new Promise<boolean>(resolve => { release = resolve; }); };
  const first = queuedConfirmation(confirm, "main", "", main.signal);
  await new Promise(resolve => setTimeout(resolve, 0));
  const waiting = queuedConfirmation(confirm, "worker", "", worker.signal);
  worker.abort(); assert.equal(await waiting, false);
  assert.equal(opened, 1); assert.equal(main.signal.aborted, false);
  release(true); assert.equal(await first, true);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(opened, 1);
});
