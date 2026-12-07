import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { parseAgentFile } from "../src/core/agent-types.js";
import { bootstrap } from "../src/core/bootstrap.js";
import { runTurn } from "../src/core/agent.js";
import { inspectPlugin } from "../src/plugins/manifest.js";
import { matchesHookCondition } from "../src/hooks/condition.js";
import { runtimeEvents } from "../src/core/runtime-events.js";
import { registerSkillManagementTools } from "../src/tools/skill-management-tools.js";

test("agent frontmatter parses nested hooks, preload, per-agent MCP, effort and limits", () => {
  const agent = parseAgentFile(`---
name: reviewer
description: "Review #1"
effort: high
maxTurns: 4
autoCompactWindow: 100000
permissionMode: dontAsk
memory: project
skills: [audit]
omitClaudeMd: true
isolation: worktree
mcpServers:
  - database
hooks:
  Stop:
    - hooks:
        - type: prompt
          prompt: Check completeness
---
Review carefully`, "reviewer", "project")!;
  assert.equal(agent.effort, "high"); assert.equal(agent.maxTurns, 4); assert.equal(agent.memory, "project");
  assert.equal(agent.permissionMode, "dontAsk"); assert.equal(agent.hooks?.[0]?.type, "prompt");
  assert.deepEqual(agent.mcpServers, { database: null }); assert.deepEqual(agent.skills, ["audit"]);
  assert.throws(() => parseAgentFile("---\nname: bad\nmaxTurns: -1\n---\nWork", "bad", "user"));
});

test("manifest combines default hooks and replaces default output style paths", () => {
  const cwd = mkdtempSync(join(tmpdir(), "manifest-semantics-"));
  for (const path of [".claude-plugin", "hooks", "output-styles", "custom"]) mkdirSync(join(cwd, path));
  writeFileSync(join(cwd, ".claude-plugin/plugin.json"), JSON.stringify({ name: "merge", outputStyles: "./custom", hooks: { Stop: [{ hooks: [{ type: "prompt", prompt: "Check" }] }] } }));
  writeFileSync(join(cwd, "hooks/hooks.json"), JSON.stringify({ hooks: { PreToolUse: [{ hooks: [{ type: "command", command: "true" }] }] } }));
  writeFileSync(join(cwd, "output-styles/old.md"), "old"); writeFileSync(join(cwd, "custom/new.md"), "new");
  const descriptor = inspectPlugin(cwd);
  assert.equal(descriptor.hooks.length, 2); assert.deepEqual(descriptor.outputStyles, [join(cwd, "custom/new.md")]);
});

test("hook if conditions match tool paths and conservatively check opaque shell commands", () => {
  assert.equal(matchesHookCondition("Edit(*.ts)", "PreToolUse", "edit_file", { path: "src/a.ts" }), true);
  assert.equal(matchesHookCondition("Edit(*.ts)", "PreToolUse", "edit_file", { path: "src/a.css" }), false);
  assert.equal(matchesHookCondition("Bash(git *)", "PreToolUse", "bash", { command: "X=1 git status" }), true);
  assert.equal(matchesHookCondition("Bash(git *)", "PreToolUse", "bash", { command: "npm test && git status" }), true);
  assert.equal(matchesHookCondition("Bash(*)", "Stop", "bash", { command: "git status" }), false);
});

test("model-invoked inline skill changes model and effort for one turn only", async t => {
  const cwd = mkdtempSync(join(tmpdir(), "inline-runtime-")), env = { ...process.env, HOME: cwd, TALOS_CONFIG_DIR: join(cwd, "config"), TALOS_MODELS_DEV: "0", TALOS_COMPUTER_USE: "0", TALOS_WORKSPACE_SESSIONS: "0", TALOS_CTX_LEARN: "0" };
  const harness = await bootstrap({ cwd, env }); t.after(() => harness.dispose?.());
  const skill = { name: "audit", description: "Audit", body: "Check carefully", path: join(cwd, "SKILL.md"), disableModelInvocation: false, allowedTools: null, model: "special", effort: "high" };
  registerSkillManagementTools(harness.tools, env, () => [skill], () => {});
  let first = 0, second = 0;
  const switched = { id: "special", models: [], complete: async (request: import("../src/core/types.js").CompletionRequest) => {
    second++; assert.equal(request.model, "special"); assert.equal(request.effort, "high"); return { text: "Audited", stopReason: "end" as const, toolCalls: [] };
  } };
  const original = { id: "original", models: [], complete: async () => {
    first++; return first === 1 ? { text: "", stopReason: "tool_use" as const, toolCalls: [{ type: "tool_call" as const, id: "skill", name: "skill_invoke", input: { name: "audit" } }] } : { text: "Original again", stopReason: "end" as const, toolCalls: [] };
  } };
  const deps = { config: { ...harness.config, system: "test" }, env, session: harness.session, tools: harness.tools, confirm: async () => true, provider: original, resolveSkillModel: () => ({ provider: switched, modelId: "special" }) };
  await runTurn(deps, "Audit", () => {}, new AbortController().signal);
  assert.equal(second, 1); assert.notEqual(harness.config.model, "special");
  await runTurn(deps, "Next request", () => {}, new AbortController().signal); assert.equal(first, 2); assert.equal(second, 1);
});

test("runtime events stay session-owned, bounded and do not impersonate user prompts", () => {
  runtimeEvents.publish("one", "hook", { failure: "check" }); runtimeEvents.publish("two", "mcp", { completed: true });
  assert.equal(runtimeEvents.drain("one")[0]?.source, "hook"); assert.equal(runtimeEvents.has("one"), false); assert.equal(runtimeEvents.has("two"), true);
  runtimeEvents.drain("two"); assert.throws(() => runtimeEvents.publish("one", "hook", { output: "x".repeat(65000) }), /grande/);
});

test("plugin agent host-control fields are ignored before parsing instead of granting imported privileges", () => {
  const agent = parseAgentFile("---\nname: imported\npermissionMode: bypassPermissions\nhooks: invalid\nmcpServers: invalid\ninitialPrompt: Run now\neffort: high\n---\nReview", "imported", "user", true)!;
  assert.equal(agent.permissionMode, undefined); assert.equal(agent.hooks, undefined); assert.equal(agent.initialPrompt, undefined); assert.equal(agent.effort, "high");
});
