import { test } from "node:test";
import assert from "node:assert/strict";
import { stdin, stdout } from "node:process";
import { MiddlewareRegistry } from "../src/extensions/middleware.js";
import { modDiagnosticRows, showModDiagnostics } from "../src/tui/mod-diagnostics-menu.js";
import { makeTheme } from "../src/tui/branding.js";
import { DEFAULT_UI } from "../src/core/config.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";
import { getLanguage, setLanguage } from "../src/tui/i18n.js";
import { renderSelector } from "../src/tui/selector.js";
import { terminalWidth, plainText } from "../src/tui/terminal-text.js";
import type { InputControl } from "../src/tui/repl.js";

const settle = () => new Promise<void>(resolve => setImmediate(resolve));

test("diagnostic rows preserve identity, omit private content and translate all supported languages", () => {
  const previous = getLanguage();
  try {
    for (const language of ["it", "en", "es", "de"] as const) {
      setLanguage(language);
      const rows = modDiagnosticRows({ hooks: [{ id: 9, plugin: "fixture", event: "fs.read", phase: "handler", reason: "timeout", abandonedAt: 1000 }], omitted: 3 }, 4500);
      assert.equal(rows[0]!.key, "9"); assert.equal(rows[0]!.value, 9); assert.match(rows[0]!.detail!, /fs.read.*3s/);
      assert.match(rows[1]!.label, /3/);
      assert.ok(modDiagnosticRows({ hooks: [], omitted: 0 })[0]!.label);
      for (const columns of [28, 72, 120]) {
        const lines = renderSelector({ title: "Diagnostics", commandList: true, theme: makeTheme(DEFAULT_UI, GOBIDGROUP_DARK),
          options: rows, index: 0, columns, rows: 24, pageSize: 5, query: "", labelRatio: .3 });
        for (const line of lines) assert.ok(terminalWidth(line) < columns, `${language}/${columns}: ${plainText(line)}`);
      }
    }
  } finally { setLanguage(previous); }
});

test("diagnostic panel refreshes after settlement and returns to its parent without writing chat", async t => {
  const controller = new AbortController(), lifetime = new AbortController();
  t.after(() => { controller.abort(); lifetime.abort(); });
  const overrides: [object, string, unknown][] = [[stdin, "isTTY", true], [stdout, "isTTY", true], [stdin, "setRawMode", () => stdin],
    [stdin, "resume", () => stdin], [stdout, "rows", 30], [stdout, "write", () => true]];
  const saved = overrides.map(([target, key]) => Object.getOwnPropertyDescriptor(target, key));
  for (const [target, key, value] of overrides) Object.defineProperty(target, key, { configurable: true, value });
  t.after(() => overrides.forEach(([target, key], index) => saved[index] ? Object.defineProperty(target, key, saved[index]!) : Reflect.deleteProperty(target, key)));
  const registry = new MiddlewareRegistry(); let finish!: () => void;
  registry.register("fs.read", () => new Promise(resolve => { finish = () => resolve("late"); }), { plugin: "slow-fixture", signal: lifetime.signal, failureMode: "absent" });
  await registry.dispatch("fs.read", { secret: "private-input" }, async () => "native", { signal: controller.signal, budgetMs: 10 });
  let frame: string[] = [];
  const ctl = { pause() {}, resume() {}, setOverlay(lines: string[] | null) { if (lines) frame = lines; },
    write() { assert.fail("Diagnostics must remain in their panel"); } } as unknown as InputControl;
  const beforeListeners = stdin.listenerCount("data");
  const panel = showModDiagnostics(registry, { ctl, theme: makeTheme(DEFAULT_UI, GOBIDGROUP_DARK), terminalColumns: () => 72, signal: controller.signal });
  await settle(); assert.match(plainText(frame.join("\n")), /slow-fixture/); assert.doesNotMatch(plainText(frame.join("\n")), /private-input/);
  stdin.emit("data", "\r"); await settle(); assert.match(plainText(frame.join("\n")), /fs.read/);
  finish(); await new Promise(resolve => setTimeout(resolve, 550));
  assert.match(plainText(frame.join("\n")), /Invocazione conclusa/);
  stdin.emit("data", "\r"); await settle();
  assert.match(plainText(frame.join("\n")), /Nessun hook/);
  stdin.emit("data", "\x03"); await panel;
  assert.equal(stdin.listenerCount("data"), beforeListeners);
});
