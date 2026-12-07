import { test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { SelectorMouseInput, selectorMouseIndex } from "../src/tui/selector-mouse.js";
import { renderSelector } from "../src/tui/selector.js";
import { makeTheme } from "../src/tui/branding.js";
import type { TalosUiConfig } from "../src/core/config.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";
import { plainText } from "../src/tui/terminal-text.js";

test("mouse reports survive splitting at every byte without entering the search query", () => {
  const report = "\x1b[<0;12;18M";
  for (let cut = 1; cut < report.length; cut++) {
    let text = "";
    const events: unknown[] = [];
    const input = new SelectorMouseInput(s => text += s, e => events.push(e));
    input.push("/he" + report.slice(0, cut)); input.push(report.slice(cut) + "lp"); input.dispose();
    assert.equal(text, "/help");
    assert.deepEqual(events, [{ button: 0, x: 12, y: 18, press: true }]);
  }
});

test("a bare Escape is released and cleanup cancels pending input", async () => {
  let text = "";
  const input = new SelectorMouseInput(s => text += s, () => {});
  input.push("\x1b"); await delay(60); assert.equal(text, "\x1b");
  input.push("\x1b"); input.dispose(); await delay(60); assert.equal(text, "\x1b");
});

test("mouse rows match scrolled, bottom-aligned overlays and reject title/footer", () => {
  const frame = { rows: 24, renderedRows: 10, columns: 80, count: 40, index: 20, pageSize: 7, x: 5 };
  assert.equal(selectorMouseIndex({ ...frame, y: 16 }), 17);
  assert.equal(selectorMouseIndex({ ...frame, y: 22 }), 23);
  for (const y of [1, 15, 23, 24]) assert.equal(selectorMouseIndex({ ...frame, y }), null);
  assert.equal(selectorMouseIndex({ ...frame, y: 18, x: 90 }), null);
});

test("help shows descriptions only on the selected row", () => {
  const options = [{ label: "/copy", detail: "Copy the response", value: 0 }, { label: "/queue", detail: "Manage waiting messages", value: 1 }];
  const theme = makeTheme({} as TalosUiConfig, GOBIDGROUP_DARK);
  const frame = plainText(renderSelector({ title: "Commands", options, index: 1, pageSize: 7, columns: 100, theme, selectedDetailsOnly: true }).join("\n"));
  assert.match(frame, /\/copy/); assert.match(frame, /\/queue/);
  assert.doesNotMatch(frame, /Copy the response/); assert.match(frame, /Manage waiting messages/);
});


test("focus reports survive every chunk boundary without entering menu search", () => {
  const input = "abc\x1b[O\x1b[Idef";
  for (let split = 1; split < input.length; split++) {
    let text = ""; const focused: boolean[] = [];
    const decoder = new SelectorMouseInput(chunk => { text += chunk; }, () => {}, focus => focused.push(focus));
    decoder.push(input.slice(0, split)); decoder.push(input.slice(split)); decoder.dispose();
    assert.equal(text, "abcdef"); assert.deepEqual(focused, [false, true]);
  }
});

test("a terminal that answers every focus enable with focus-in does not trigger a redraw loop", async t => {
  const { stdin, stdout } = await import("node:process");
  const { selectOption } = await import("../src/tui/selector.js");
  const overrides: [object, string, unknown][] = [[stdin, "isTTY", true], [stdout, "isTTY", true], [stdin, "setRawMode", () => stdin],
    [stdin, "resume", () => stdin], [stdout, "rows", 30], [stdout, "columns", 100]];
  const saved = overrides.map(([target, key]) => Object.getOwnPropertyDescriptor(target, key));
  for (const [target, key, value] of overrides) Object.defineProperty(target, key, { configurable: true, value });
  const write = stdout.write;
  let enables = 0;
  stdout.write = ((chunk: string | Uint8Array) => {
    if (String(chunk).includes("\x1b[?1004h")) { enables++; if (enables < 50) setImmediate(() => stdin.emit("data", "\x1b[I")); }
    return true;
  }) as typeof stdout.write;
  t.after(() => { stdout.write = write; overrides.forEach(([target, key], i) => saved[i] ? Object.defineProperty(target, key, saved[i]!) : Reflect.deleteProperty(target, key)); });
  let frames = 0;
  const ctl = { pause() {}, resume() {}, write() {}, setOverlay(lines: string[] | null) { if (lines) frames++; }, redraw() {} };
  const controller = new AbortController();
  const theme = makeTheme({} as TalosUiConfig, GOBIDGROUP_DARK);
  const pending = selectOption({ ctl, theme, title: "/theme", terminalColumns: () => 100, signal: controller.signal,
    options: [{ label: "Auto", detail: "", value: "auto" }, { label: "White", detail: "", value: "white" }] });
  await delay(80);
  assert.equal(enables, 1, "pointer and focus modes are enabled once, not on every frame");
  assert.ok(frames <= 2, `no redraw loop: ${frames} frames`);
  stdin.emit("data", "\x1b[O"); await delay(10); stdin.emit("data", "\x1b[I"); await delay(10);
  assert.equal(frames, 2, "a real focus regain redraws once");
  controller.abort(); await pending;
});
