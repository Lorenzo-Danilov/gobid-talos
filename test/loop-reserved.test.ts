import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stdin, stdout } from "node:process";
import { ScheduledPrompts } from "../src/core/scheduled-prompts.js";
import { registerAutomationTools } from "../src/tools/automation.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { showAutomationMenu } from "../src/tui/automation-menu.js";
import { BottomInput } from "../src/tui/bottom-input.js";
import { makeTheme } from "../src/tui/branding.js";
import { ReviewStore } from "../src/tui/review-store.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";

test("a live client cannot confirm /loop with keys or text while the panel waits for the person", async t => {
  const overrides: [object, string, unknown][] = [[stdin, "isTTY", true], [stdout, "isTTY", true], [stdin, "setRawMode", () => stdin],
    [stdin, "resume", () => stdin], [stdin, "pause", () => stdin], [stdout, "write", () => true]];
  const previous = overrides.map(([target, name]) => Object.getOwnPropertyDescriptor(target, name));
  overrides.forEach(([target, name, value]) => Object.defineProperty(target, name, { configurable: true, writable: true, value }));
  t.after(() => overrides.forEach(([target, name], i) => {
    const old = previous[i];
    if (old) Object.defineProperty(target, name, old); else Reflect.deleteProperty(target, name);
  }));
  const cwd = mkdtempSync(join(tmpdir(), "loop-reserved-")), env = { ...process.env, HOME: cwd, TALOS_CONFIG_DIR: join(cwd, "config") };
  const tools = new ToolRegistry(), stop = new AbortController();
  registerAutomationTools(tools, env);
  const input = new BottomInput({ promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null, review: new ReviewStore(),
    onSessionSubmit: () => ({ ok: true }), onSubmit: async () => {}, onQuit() {} });
  const inner = input as unknown as { active: boolean; cols(): number; rows(): number; paint(rows: readonly string[]): void };
  inner.active = true; inner.cols = () => 100; inner.rows = () => 30; inner.paint = () => {};
  const harness = { config: { cwd, sessionDir: cwd }, env, session: { id: "s" }, tools };
  const menu = showAutomationMenu("loop", "5m controlla", harness as never,
    { ctl: input, theme: makeTheme({} as never, GOBIDGROUP_DARK), terminalColumns: () => 100, signal: stop.signal } as never);
  for (let i = 0; i < 200 && !input.panelOpen; i++) await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(input.panelOpen, true);
  assert.equal(input.waitingForUser, true);
  await new Promise(resolve => setTimeout(resolve, 600));
  assert.equal(input.externalKeys("\r").ok, false);
  assert.equal(input.externalInput("1", "main").ok, false);
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(new ScheduledPrompts(env).list("s").length, 0);
  stop.abort();
  await menu;
  assert.equal(new ScheduledPrompts(env).list("s").length, 0);
});
