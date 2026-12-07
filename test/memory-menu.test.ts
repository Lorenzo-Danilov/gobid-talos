import { test } from "node:test";
import assert from "node:assert/strict";
import { stdin, stdout } from "node:process";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { showMemoryMenu } from "../src/tui/memory-menu.js";
import { listMemories } from "../src/core/project-memory.js";
import { makeTheme } from "../src/tui/branding.js";
import { DEFAULT_UI } from "../src/core/config.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";
import { plainText } from "../src/tui/terminal-text.js";
import type { InputControl } from "../src/tui/repl.js";

test("memory import stays in full panels, previews before saving and refreshes the row list", async t => {
  const overrides: [object, string, unknown][] = [[stdin, "isTTY", true], [stdout, "isTTY", true], [stdin, "setRawMode", () => stdin],
    [stdin, "resume", () => stdin], [stdout, "rows", 30], [stdout, "write", () => true]];
  const saved = overrides.map(([target, key]) => Object.getOwnPropertyDescriptor(target, key));
  for (const [target, key, value] of overrides) Object.defineProperty(target, key, { configurable: true, value });
  t.after(() => overrides.forEach(([target, key], i) => saved[i] ? Object.defineProperty(target, key, saved[i]!) : Reflect.deleteProperty(target, key)));
  const root = mkdtempSync(join(tmpdir(), "talos-memory-menu-")), source = join(root, ".codex", "memories"), dir = join(root, "talos");
  mkdirSync(source, { recursive: true });
  const body = "Use compact interfaces for this project."; writeFileSync(join(source, "memory_summary.md"), body);
  let frame: string[] = [];
  const ctl = { pause() {}, resume() {}, write() { assert.fail("memory menus do not write into chat"); },
    setOverlay(lines: string[] | null) { if (lines) frame = lines; }, promptInput: async () => null } as unknown as InputControl;
  const controller = new AbortController(); t.after(() => controller.abort());
  const pending = showMemoryMenu({ dir, cwd: root, env: { HOME: root }, ctl, theme: makeTheme(DEFAULT_UI, GOBIDGROUP_DARK), terminalColumns: () => 100, signal: controller.signal });
  const press = async (data: string) => { stdin.emit("data", data); await new Promise(resolve => setImmediate(resolve)); };
  assert.equal(frame.length, 29); assert.match(plainText(frame.join("\n")), /Import/);
  await press("\r");
  await press("\r");
  await press("\r");
  assert.match(plainText(frame.join("\n")), /Anteprima|preview/i);
  assert.equal(listMemories(dir).length, 0);
  await press("\r");
  assert.equal(listMemories(dir).length, 0);
  await press("\r");
  assert.equal(listMemories(dir).length, 1);
  assert.equal(readFileSync(join(source, "memory_summary.md"), "utf8"), body);
  await press("\r");
  assert.match(plainText(frame.join("\n")), /reference/);
  await press("\x03"); await pending;
});
