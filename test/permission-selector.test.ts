import { test } from "node:test";
import assert from "node:assert/strict";
import { stdin, stdout } from "node:process";
import { selectOption } from "../src/tui/selector.js";
import { renderPermissionPanel } from "../src/tui/permission-panel.js";
import { makeTheme } from "../src/tui/branding.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";
import type { TalosUiConfig } from "../src/core/config.js";

test("permission mouse clicks target only the visible options and focus reports never approve an action", async t => {
  const restorers: (() => void)[] = [];
  const set = (object: object, key: string, value: unknown) => {
    const old = Object.getOwnPropertyDescriptor(object, key);
    restorers.push(() => { if (old) Object.defineProperty(object, key, old); else Reflect.deleteProperty(object, key); });
    Object.defineProperty(object, key, { configurable: true, writable: true, value });
  };
  const controller = new AbortController();
  let overlay: string[] = [], resumed = 0, redrawn = 0, settled = false;
  set(stdin, "isTTY", true); set(stdout, "isTTY", true); set(stdout, "rows", 24);
  set(stdin, "setRawMode", () => stdin); set(stdout, "write", () => true);
  t.after(() => { controller.abort(); for (const restore of restorers.reverse()) restore(); });
  const theme = makeTheme({} as TalosUiConfig, GOBIDGROUP_DARK);
  const options = [{ key: "yes", label: "Yes, run it", detail: "", value: true }, { key: "no", label: "No, cancel", detail: "", value: false }];
  const ctl = { pause() {}, resume() { resumed++; }, write() {}, setOverlay(lines: string[] | null) { overlay = lines ?? []; }, redraw() { redrawn++; } };
  const chosen = selectOption({ title: "Allow: bash", hint: "pwd; git status --short", permission: true,
    options, currentKey: "yes", theme, ctl, signal: controller.signal, terminalColumns: () => 80 });
  void chosen.then(() => { settled = true; });
  const view = renderPermissionPanel({ title: "Allow: bash", command: "pwd; git status --short", options, index: 0, columns: 80, rows: 24, theme });
  assert.equal(overlay.length, view.lines.length);
  const top = 24 - overlay.length + 1;
  stdin.emit("data", Buffer.from(`\x1b[<0;5;${top + 1}M`));
  await new Promise(resolve => setImmediate(resolve)); assert.equal(settled, false);
  const noRow = top + view.optionRows[1]!;
  const noCol = (view.optionRanges[1] as { x0?: number }).x0 ?? 5;
  stdin.emit("data", Buffer.from(`\x1b[<0;${noCol};${noRow}M`));
  stdin.emit("data", Buffer.from("\x1b[O\x1b[I"));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(settled, false); assert.equal(redrawn, 1);
  stdin.emit("data", Buffer.from(`\x1b[<0;${noCol};${noRow}M`));
  assert.equal((await chosen)?.value, false);
  assert.equal(resumed, 1);
});
