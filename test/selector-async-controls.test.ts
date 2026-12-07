import { test } from "node:test";
import assert from "node:assert/strict";
import { stdin, stdout } from "node:process";
import { selectOption } from "../src/tui/selector.js";
import { makeTheme } from "../src/tui/branding.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";
import type { TalosUiConfig } from "../src/core/config.js";
import { plainText } from "../src/tui/terminal-text.js";

test("settings panel shows asynchronous write errors and cancels in-flight writes on close", async t => {
  const replace = (object: object, key: string, value: unknown) => {
    const descriptor = Object.getOwnPropertyDescriptor(object, key);
    Object.defineProperty(object, key, { configurable: true, value });
    t.after(() => { if (descriptor) Object.defineProperty(object, key, descriptor); else Reflect.deleteProperty(object, key); });
  };
  replace(stdin, "isTTY", true); replace(stdout, "isTTY", true);
  replace(stdin, "setRawMode", () => stdin); replace(stdin, "resume", () => stdin); replace(stdin, "pause", () => stdin);
  replace(stdout, "write", () => true);
  const controller = new AbortController(), timeout = setTimeout(() => controller.abort(), 3000);
  t.after(() => clearTimeout(timeout));
  let writes = 0, sawError = false, activeSignal: AbortSignal | undefined;
  let phase = 0;
  const result = await selectOption({ title: "/config", options: [{ key: "effort", value: "effort", label: "Effort", detail: "Reasoning" }],
    theme: makeTheme({} as TalosUiConfig, GOBIDGROUP_DARK), terminalColumns: () => 80, commandList: true, signal: controller.signal,
    rowControls: { values: () => ["low", "high"], current: () => "low", change: async (_option, _value, signal) => {
      writes++; activeSignal = signal;
      if (writes === 1) throw new Error("Write rejected");
      controller.abort();
      await new Promise<void>(resolve => { if (signal?.aborted) resolve(); else signal?.addEventListener("abort", () => resolve(), { once: true }); });
    } },
    ctl: { pause() {}, resume() {}, write() {}, setOverlay(lines) {
      if (!lines) return;
      if (phase === 0) { phase = 1; setImmediate(() => stdin.emit("data", Buffer.from("\x1b[C"))); }
      if (phase === 1 && plainText(lines.join("\n")).includes("Write rejected")) {
        sawError = true; phase = 2; setImmediate(() => stdin.emit("data", Buffer.from("\x1b[C")));
      }
    } } });
  assert.equal(result, null); assert.equal(sawError, true); assert.equal(writes, 2); assert.equal(activeSignal?.aborted, true);
});
