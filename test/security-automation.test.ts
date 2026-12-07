import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { sandboxBackend } from "../src/core/sandbox.js";
import { bashTool } from "../src/tools/builtin.js";
import { normalizePermissionRules, permissionDecision, permissionGlob } from "../src/core/permission-rules.js";
import { createToolExecutor } from "../src/core/tool-executor.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { ScheduledPrompts, nextCron } from "../src/core/scheduled-prompts.js";
import { GoalStore } from "../src/core/goals.js";
import { runtimeEvents } from "../src/core/runtime-events.js";

function fixture() { const cwd = mkdtempSync(join(tmpdir(), "security-automation-")); return { cwd, env: { ...process.env, HOME: cwd, TALOS_CONFIG_DIR: join(cwd, "config"), TALOS_NO_GLOBAL_CONFIG: "0" } }; }

test("OS sandbox actually permits workspace writes while hiding credentials and host files", { skip: process.platform !== "linux" || !sandboxBackend() }, async () => {
  const { cwd, env } = fixture(), outside = mkdtempSync(join(tmpdir(), "sandbox-outside-"));
  mkdirSync(join(cwd, ".aws")); writeFileSync(join(cwd, ".aws/credentials"), "DO-NOT-READ"); writeFileSync(join(outside, "file"), "original");
  const ctx = { cwd, env: { ...env, TALOS_SANDBOX: "1", TALOS_SANDBOX_NETWORK: "0", PRIVATE_API_KEY: "DO-NOT-EXPOSE" }, signal: new AbortController().signal, confirm: async () => true };
  const write = await bashTool.handler({ command: "printf workspace > result.txt", timeout_seconds: 5 }, ctx);
  assert.equal(typeof write === "object" && write.isError, false, JSON.stringify(write)); assert.equal(readFileSync(join(cwd, "result.txt"), "utf8"), "workspace");
  const secret = await bashTool.handler({ command: 'cat "$HOME/.aws/credentials"; printf "%s" "$PRIVATE_API_KEY"', timeout_seconds: 5 }, ctx);
  assert.doesNotMatch(JSON.stringify(secret), /DO-NOT-READ|DO-NOT-EXPOSE/);
  await bashTool.handler({ command: `printf changed > '${join(outside, "file")}'`, timeout_seconds: 5 }, ctx);
  assert.equal(readFileSync(join(outside, "file"), "utf8"), "original");
});

test("permission deny wins over allow and quoted command words cannot evade matching", async () => {
  const rules = normalizePermissionRules({ allow: ["Bash(git status:*)", "Read"], deny: ["Bash(rm *)", "Read(secret/**)"] });
  const call = (name: string, input: Record<string, unknown>) => ({ type: "tool_call" as const, id: "1", name, input });
  assert.equal(permissionDecision(rules, call("bash", { command: 'g"it" sta\'tus\' --short' }), "/tmp", {}), "allow");
  assert.equal(permissionDecision(rules, call("bash", { command: 'r"m" -rf file' }), "/tmp", {}), "deny");
  assert.equal(permissionDecision(rules, call("read_file", { path: "secret/a.txt" }), "/tmp", {}), "deny");
  assert.equal(permissionGlob("src/**/*.ts", "src/a.ts", true), true); assert.equal(permissionGlob("src/*.ts", "src/nested/a.ts", true), false);
  const tools = new ToolRegistry(); let executed = false;
  tools.register({ name: "read_file", description: "Fixture", schema: { type: "object" }, handler: async () => { executed = true; return "read"; } });
  const execute = createToolExecutor({ cwd: "/tmp", tools, signal: new AbortController().signal, confirm: async () => false, permissionDecision: () => "ask" });
  assert.equal((await execute(call("read_file", { path: "a.txt" }))).isError, true); assert.equal(executed, false);
});

test("schedules persist, coalesce overdue intervals and preserve ownership", () => {
  const { env } = fixture(), scheduler = new ScheduledPrompts(env), now = Date.parse("2026-11-06T12:00:00Z");
  const task = scheduler.create("session", { prompt: "Check deployment", every_seconds: 60, time_zone: "Europe/Rome" }, now);
  assert.equal(scheduler.tick("other", now + 60000).length, 0);
  assert.equal(new ScheduledPrompts(env).tick("session", now + 600000).length, 1);
  assert.equal(scheduler.tick("session", now + 600000).length, 0);
  assert.throws(() => scheduler.cancel(task.id, "other"), /appartenente/); scheduler.cancel(task.id, "session"); assert.equal(scheduler.list("session")[0]?.active, false);
  assert.equal(nextCron("*/5 * * * *", now, "UTC"), now + 300000);
  assert.throws(() => nextCron("99 * * * *", now, "UTC"), /Intervallo/);
});

test("goal verification continues only when requested and a concurrent pause cannot be undone", async () => {
  const { cwd } = fixture(), store = new GoalStore(cwd, "goal-session"), signal = new AbortController().signal;
  store.set("Tests pass");
  const provider = { id: "fixture", models: [], complete: async () => ({ text: '{"decision":"continue","reason":"One test fails"}', stopReason: "end" as const, toolCalls: [] }) };
  assert.equal((await store.review(provider, "fixture", [], signal))?.state, "active"); assert.equal(runtimeEvents.has("goal-session"), true);
  store.pause(); assert.equal(runtimeEvents.has("goal-session"), false);
  store.resume(); runtimeEvents.drain("goal-session");
  let resolve!: (value: Awaited<ReturnType<typeof provider.complete>>) => void;
  const pending = store.review({ ...provider, complete: () => new Promise(done => { resolve = done; }) }, "fixture", [], signal);
  store.pause(); resolve({ text: '{"decision":"continue","reason":"More work"}', stopReason: "end", toolCalls: [] });
  assert.equal((await pending)?.state, "paused"); assert.equal(runtimeEvents.has("goal-session"), false);
});

test("permission path rules also check existing symlink ancestors for new files", async () => {
  const { symlinkSync } = await import("node:fs");
  const { cwd, env } = fixture(); mkdirSync(join(cwd, "secret")); symlinkSync(join(cwd, "secret"), join(cwd, "public"));
  const rules = normalizePermissionRules({ allow: ["Write(public/**)"], deny: ["Write(secret/**)"] });
  assert.equal(permissionDecision(rules, { type: "tool_call", id: "x", name: "write_file", input: { path: "public/new/deep.txt" } }, cwd, env), "deny");
});

test("scheduled deliveries survive a restart, deduplicate in flight and require an explicit retry after failure", () => {
  const { env } = fixture(), scheduler = new ScheduledPrompts(env), now = Date.now(), owner = "durable-schedule-owner";
  scheduler.create(owner, { prompt: "Check deployment", every_seconds: 1 }, now); scheduler.tick(owner, now + 1000);
  const pending = new ScheduledPrompts(env).deliveries(owner)[0]!; assert.equal(pending.state, "queued");
  const unsubscribe = runtimeEvents.onSettled((event, success) => { if (event.sessionId === owner) scheduler.acknowledge(event.id, owner, success); });
  try {
    runtimeEvents.publish(owner, "scheduled_prompt", { id: pending.task.id }, pending.id); runtimeEvents.publish(owner, "scheduled_prompt", { id: pending.task.id }, pending.id);
    assert.equal(runtimeEvents.drain(owner).length, 1); runtimeEvents.publish(owner, "scheduled_prompt", { id: pending.task.id }, pending.id); assert.equal(runtimeEvents.has(owner), false);
    runtimeEvents.settle(owner, false); assert.equal(scheduler.deliveries(owner)[0]?.state, "failed");
    scheduler.retry(pending.id, owner); assert.equal(new ScheduledPrompts(env).deliveries(owner)[0]?.state, "queued");
    runtimeEvents.publish(owner, "scheduled_prompt", {}, pending.id); runtimeEvents.drain(owner); runtimeEvents.settle(owner, true); assert.equal(scheduler.deliveries(owner)[0]?.state, "completed");
  } finally { unsubscribe(); runtimeEvents.drain(owner); runtimeEvents.settle(owner, false); }
});
