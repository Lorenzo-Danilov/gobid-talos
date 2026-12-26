import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { guardPermissionMode } from "../src/core/permission-policy.js";
import { permissionDecision, type PermissionRules } from "../src/core/permission-rules.js";
import type { ToolContext } from "../src/core/types.js";
import { asShellHook, matchesHookCondition } from "../src/hooks/condition.js";
import { authorizeShellText, type ShellTextRequest } from "../src/tools/terminal-permission.js";

const cwd = tmpdir(), env = { TALOS_NO_GLOBAL_CONFIG: "1", HOME: "/home/prova" };

async function check(request: Partial<ShellTextRequest>, rules: Partial<PermissionRules> = {}, extra: Partial<ToolContext> = {}) {
  const asked: string[] = [];
  const ctx: ToolContext = { cwd, env, signal: new AbortController().signal, permissionDecision: call => permissionDecision({ allow: [], ask: [], deny: [], ...rules }, call, cwd, env),
    guardToolCall: call => guardPermissionMode("bypassPermissions", call), confirm: async action => { asked.push(action); return true; }, ...extra };
  const refusal = await authorizeShellText({ commands: [], detail: "prova", cwd, kind: "posix", ...request }, ctx);
  return { refusal, asked };
}

test("a destructive command is refused whole, assembled or only visible on the screen", async () => {
  await assert.rejects(check({ commands: ["rm -rf /"] }), /rm ricorsivo/);
  await assert.rejects(check({ commands: ["/"], shownLine: "utente@pc:~$ rm -rf /" }), /rm ricorsivo/);
  await assert.rejects(check({ shownLine: "➜ progetto rm -rf ~", uncertain: true }), /rm ricorsivo/);
  assert.equal((await check({ commands: ["ls"], shownLine: "$ ls" })).refusal, undefined);
});

test("bash rules decide for typed text and for the line on the screen", async () => {
  await assert.rejects(check({ commands: ["touch a"] }, { deny: ["Bash(touch *)"] }), /negata/);
  await assert.rejects(check({ commands: ["a"], shownLine: "$ touch a" }, { deny: ["Bash(touch *)"] }), /negata/);
  assert.deepEqual((await check({ commands: ["npm test"] }, { allow: ["Bash(npm *)"] })).asked, []);
  assert.deepEqual((await check({ commands: ["npm test"] }, { ask: ["Bash(npm *)"] })).asked, ["permission_rule_ask"]);
  assert.deepEqual((await check({ commands: ["npm test"] })).asked, ["bash"]);
});

test("a line that cannot be known is never allowed by a rule", async () => {
  assert.deepEqual((await check({ shownLine: "$ npm test", uncertain: true }, { allow: ["Bash(npm *)"] })).asked, ["bash"]);
  assert.deepEqual((await check({ shownLine: "$ npm test", uncertain: true }, { deny: ["Bash(touch *)"] })).asked, ["permission_rule_ask"]);
});

test("without bash, or with git in a shared team folder, terminals are refused too", async () => {
  const without = { get: () => undefined, catalog: () => [] } as unknown as ToolContext["tools"];
  assert.match((await check({ commands: ["ls"] }, {}, { tools: without })).refusal!, /non sono disponibili/);
  assert.match((await check({ commands: ["git push"] }, {}, { kingdom: { id: "k", self: "a" } })).refusal!, /squadra/);
});

test("hooks written for bash also see terminals", () => {
  const opened = asShellHook("terminal_open", { command: "git push" }), typed = asShellHook("terminal_write", { id: "shell1", text: "git push" });
  for (const view of [opened, typed]) assert.equal(matchesHookCondition("Bash(git *)", "PreToolUse", view.tool, view.input), true);
  assert.equal(asShellHook("read_file", { path: "a" }).tool, "read_file");
});
