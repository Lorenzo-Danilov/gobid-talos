import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { backgroundManager } from "../src/core/background.js";
import { createToolRegistry } from "../src/core/bootstrap.js";
import { stopMovedCommands } from "../src/core/foreground-limit.js";
import { createToolExecutor } from "../src/core/tool-executor.js";
import type { ToolContext } from "../src/core/types.js";
import { prepareSkill } from "../src/skills/skill-runtime.js";
import type { Skill } from "../src/skills/skills.js";
import { commandDisplayOutput, commandResultState } from "../src/tui/command-transcript.js";

const posix = { skip: process.platform === "win32" };
let calls = 0;

function workspace(t: TestContext, extra: NodeJS.ProcessEnv = {}) {
  const cwd = mkdtempSync(join(tmpdir(), "talos-foreground-"));
  const env = { ...process.env, TALOS_CONFIG_DIR: join(cwd, "config"), TALOS_SANDBOX: "0", ...extra };
  const tools = createToolRegistry(env), sessionId = "foreground-" + cwd;
  const ctx = { cwd, env, sessionId, signal: new AbortController().signal, tools, confirm: async () => true } as unknown as ToolContext;
  const execute = createToolExecutor(ctx, {});
  t.after(() => { for (const task of backgroundManager.snapshots(sessionId)) backgroundManager.kill(task.id); });
  return { ctx, run: (name: string, input: Record<string, unknown>) => execute({ type: "tool_call", id: "f" + ++calls, name, input }) };
}

const idIn = (output: string): string => /^comando in background \[(shell\d+)\]/.exec(output)?.[1] ?? assert.fail(output);

test("a command over its time keeps running and returns what it had already printed", posix, async t => {
  const { run } = workspace(t);
  const moved = await run("bash", { command: "echo prima; echo errore-utile >&2; sleep 2; echo dopo", timeout_seconds: 1 });
  assert.notEqual(moved.isError, true);
  assert.match(moved.output, /Ha superato il tempo massimo di 1s\. Output finora:\n[\s\S]*prima/); assert.match(moved.output, /errore-utile/);
  assert.match(moved.output, /Limite background: 1800s/); assert.doesNotMatch(moved.output, /^dopo$/m);
  const end = await run("bash_output", { id: idIn(moved.output) });
  assert.notEqual(end.isError, true); assert.match(end.output, /\[done · uscita 0\]/); assert.match(end.output, /dopo/);
  assert.equal(end.output.match(/^prima$/gm)?.length, 1);
});

test("moving to background no longer keeps the foreground time as a limit", posix, async t => {
  const { run } = workspace(t, { TALOS_BASH_AUTO_BACKGROUND_MS: "50" });
  const limitOf = async (input: Record<string, unknown>) => backgroundManager.get(idIn((await run("bash", { command: "sleep 30", ...input })).output))!.backgroundTimeoutMs;
  assert.equal(await limitOf({ timeout_seconds: 1 }), 1_800_000);
  assert.equal(await limitOf({ timeout_seconds: 3600 }), 3_600_000);
  assert.equal(await limitOf({ timeout_seconds: 3600, background_timeout_seconds: 60 }), 60_000);
  assert.equal(await limitOf({ timeout_seconds: 1, background_timeout_seconds: 0 }), 0);
  assert.equal(await limitOf({ timeout_seconds: 3600, background: true, yield_time_ms: 0 }), 1_800_000);
});

test("waiting for a stuck command returns at its foreground time and says so", posix, async t => {
  const { run } = workspace(t, { TALOS_BASH_AUTO_BACKGROUND_MS: "50" });
  const id = idIn((await run("bash", { command: "echo avvio; sleep 30", timeout_seconds: 1 })).output), started = Date.now();
  assert.doesNotMatch((await run("bash_output", { id, wait: false })).output, /tempo massimo/);
  const waited = await run("bash_output", { id });
  assert.ok(Date.now() - started < 5000);
  assert.match(waited.output, /\[running\]/); assert.match(waited.output, /Ha superato il tempo massimo di 1s\. Se e' bloccato fermalo con process_stop\./);
  assert.match(waited.output, /avvio/);
});

test("a program waits for the real result, and a command over its time fails instead of looking finished", posix, async t => {
  const { run } = workspace(t, { TALOS_BASH_AUTO_BACKGROUND_MS: "50" });
  const whole = await run("run_program", { code: "return await tools.bash({command:'sleep 0.6; echo finito'})" });
  assert.match(whole.output, /finito/); assert.doesNotMatch(whole.output, /comando in background/);
  const shell = await run("run_program", { code: "return (await $`sleep 0.6; echo fine-vera`).stdout" });
  assert.match(shell.output, /fine-vera/);
  const late = await run("run_program", { code: "return await tools.bash({command:'echo parziale; sleep 30', timeout_seconds:1})" });
  assert.equal(late.isError, true); assert.match(late.output, /interrotto dopo 1s \(timeout\)/); assert.match(late.output, /parziale/);
  const asked = await run("run_program", { code: "return await tools.bash({command:'sleep 30', background:true, yield_time_ms:0})" });
  assert.match(asked.output, /comando in background/);
});

test("a skill receives the output of its command, never a background notice", posix, async t => {
  const { ctx } = workspace(t, { TALOS_BASH_AUTO_BACKGROUND_MS: "50" });
  const skill = { name: "stato", path: join(ctx.cwd, "SKILL.md"), body: "Stato: !`sleep 0.5; echo pronto`" } as unknown as Skill;
  const prompt = await prepareSkill(skill, "", ctx);
  assert.match(prompt, /Stato: pronto/); assert.doesNotMatch(prompt, /comando in background/);
});

test("leaving a one-shot run stops what moved to background by itself, not what was started there", posix, async t => {
  const { run } = workspace(t);
  const moved = idIn((await run("bash", { command: "sleep 30", timeout_seconds: 1 })).output);
  const asked = idIn((await run("bash", { command: "sleep 30", background: true, yield_time_ms: 0 })).output);
  stopMovedCommands(backgroundManager);
  assert.equal(backgroundManager.get(moved)?.status, "killed"); assert.equal(backgroundManager.get(asked)?.status, "running");
});

test("the chat shows a command over its time as running, without internal names", posix, async t => {
  const { run } = workspace(t);
  const { output } = await run("bash", { command: "echo riga-uno; sleep 30", timeout_seconds: 1 });
  assert.equal(commandResultState(output), "background");
  const shown = commandDisplayOutput(output, false);
  assert.doesNotMatch(shown, /shell\d|bash_output|process_stop|\n/); assert.match(shown, /30 min/);
});
