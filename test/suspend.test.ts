import { test } from "node:test";
import assert from "node:assert/strict";
import { BottomInput } from "../src/tui/bottom-input.js";
import { DEFAULT_BINDINGS, resolveBindings, useKeyBindings } from "../src/tui/key-bindings.js";
import { suspendTalos, type SuspendIo } from "../src/tui/suspend.js";

function terminal(continues: boolean, extra: Partial<SuspendIo> = {}) {
  const steps: string[] = [];
  let listener: (() => void) | undefined;
  const io: SuspendIo = { platform: "linux", interactive: true, release: () => { steps.push("release"); }, retake: () => { steps.push("retake"); }, stop: () => { steps.push("stop"); },
    onContinue: next => { listener = next; return () => { listener = undefined; }; }, wait: async () => { if (continues) listener?.(); }, ...extra };
  const ctl = { setOverlay: () => {}, pause: () => { steps.push("pause"); }, resume: () => { steps.push("resume"); }, refresh: () => {}, setRoomStatus: () => { steps.push("notice"); } };
  return { steps, run: () => suspendTalos(ctl, io, new AbortController().signal) };
}

test("the terminal goes back to the shell and Talos takes it again with fg", async () => {
  const { steps, run } = terminal(true); await run();
  assert.deepEqual(steps, ["pause", "release", "stop", "retake", "resume"]);
});

test("where it cannot stop, Talos comes back by itself and says why", async () => {
  const alone = terminal(false); await alone.run(); assert.deepEqual(alone.steps, ["pause", "release", "stop", "retake", "resume", "notice"]);
  const refused = terminal(false, { stop: () => { throw new Error("EPERM"); } }); await refused.run(); assert.deepEqual(refused.steps.slice(-3), ["retake", "resume", "notice"]);
  const windows = terminal(true, { platform: "win32" }); await windows.run(); assert.deepEqual(windows.steps, ["notice"]);
});

test("a key can be given to it, while Ctrl+Z keeps undoing the text", t => {
  let suspended = 0;
  const input = new BottomInput({ promptText: () => ">", footerLines: () => [], completion: () => null, hint: () => "", onSubmit: async () => {}, onQuit: () => {}, onSuspend: () => { suspended++; } });
  const probe = input as unknown as { active: boolean; render(): void; feed(text: string): void; buffer: string };
  probe.active = true; probe.render = () => {}; t.after(() => { probe.active = false; useKeyBindings(DEFAULT_BINDINGS); });
  probe.feed("ciao"); probe.feed("\x1a"); assert.equal(suspended, 0); assert.equal(probe.buffer, "");
  useKeyBindings(resolveBindings({ suspend: "ctrl+z", undo: "alt+z" })); probe.feed("\x1a"); assert.equal(suspended, 1);
});
