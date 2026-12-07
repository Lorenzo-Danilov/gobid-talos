import { test } from "node:test";
import assert from "node:assert/strict";
import { stdin, stdout } from "node:process";
import { selectOption } from "../src/tui/selector.js";
import { makeTheme } from "../src/tui/branding.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";
import type { TalosUiConfig } from "../src/core/config.js";
import { plainText } from "../src/tui/terminal-text.js";

test("live panels refresh rows, preserve the selected key and stop updating when closed", async t => {
  const replace = (object: object, key: string, value: unknown) => {
    const descriptor = Object.getOwnPropertyDescriptor(object, key);
    Object.defineProperty(object, key, { configurable: true, value });
    t.after(() => { if (descriptor) Object.defineProperty(object, key, descriptor); else Reflect.deleteProperty(object, key); });
  };
  replace(stdin, "isTTY", true); replace(stdout, "isTTY", true);
  replace(stdin, "setRawMode", () => stdin); replace(stdin, "resume", () => stdin); replace(stdin, "pause", () => stdin);
  replace(stdout, "write", () => true);
  const base = [{ key: "a", value: "a", label: "First", detail: "running" }, { key: "b", value: "b", label: "Second", detail: "running" }];
  let frames = 0, refreshes = 0, ready = false;
  const controller = new AbortController(), timeout = setTimeout(() => controller.abort(), 3000); t.after(() => clearTimeout(timeout));
  const result = await selectOption({ title: "/workflows", options: base, currentKey: "b", signal: controller.signal,
    refreshOptions: () => { refreshes++; return ready ? [{ ...base[1]!, detail: "completed" }] : base; },
    theme: makeTheme({} as TalosUiConfig, GOBIDGROUP_DARK), terminalColumns: () => 80, commandList: true, fullHeight: true,
    ctl: { pause() {}, resume() {}, write() {}, setOverlay(lines) {
      if (!lines) return;
      frames++;
      if (frames === 1) ready = true;
      else if (plainText(lines.join("\n")).includes("completed")) queueMicrotask(() => stdin.emit("data", Buffer.from("\r")));
    } } });
  assert.equal(result?.key, "b"); assert.equal(result.detail, "completed");
  const count = refreshes; await new Promise(resolve => setTimeout(resolve, 550)); assert.equal(refreshes, count);
});
