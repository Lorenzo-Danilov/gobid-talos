import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ScheduledPrompts } from "../src/core/scheduled-prompts.js";
import { registerAutomationTools } from "../src/tools/automation.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { showAutomationMenu } from "../src/tui/automation-menu.js";
import { makeTheme } from "../src/tui/branding.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";

async function loop(answer: string) {
  const cwd = mkdtempSync(join(tmpdir(), "loop-confirm-")), env = { ...process.env, HOME: cwd, TALOS_CONFIG_DIR: join(cwd, "config") };
  const tools = new ToolRegistry(), said: string[] = [], answers = [answer];
  registerAutomationTools(tools, env);
  const linear = { say: (text: string) => { said.push(text); }, ask: async () => { await new Promise(resolve => setTimeout(resolve, 450)); return answers.shift() ?? null; } };
  const harness = { config: { cwd, sessionDir: cwd }, env, session: { id: "s" }, tools };
  await showAutomationMenu("loop", "5m controlla", harness as never, { ctl: { linear, write() {}, promptInput: async () => null }, theme: makeTheme({} as never, GOBIDGROUP_DARK), terminalColumns: () => 80, signal: new AbortController().signal } as never);
  return { said: said.join("\n"), schedules: new ScheduledPrompts(env).list("s") };
}

test("the confirmation of /loop is a permission request reserved to the person", async () => {
  const accepted = await loop("1");
  assert.match(accepted.said, /Richiesta di permesso: \/loop/);
  assert.equal(accepted.schedules.length, 1);
  assert.equal((await loop("2")).schedules.length, 0);
});
