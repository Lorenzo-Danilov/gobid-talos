import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { skillFromFile, type Skill } from "../src/skills/skills.js";
import { prepareSkill } from "../src/skills/skill-runtime.js";
import { expandSkillArguments } from "../src/skills/skill-arguments.js";
import { matchesSkillGrant } from "../src/skills/skill-permissions.js";
import { parseFrontmatterDocument } from "../src/core/frontmatter.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { bootstrap } from "../src/core/bootstrap.js";
import { runTurn } from "../src/core/agent.js";

test("skill frontmatter preserves nested hooks, fork options and quoted hashes", () => {
  const root = mkdtempSync(join(tmpdir(), "skill-depth-")), path = join(root, "SKILL.md");
  writeFileSync(path, `---
name: review
description: "Review #1"
user-invocable: false
disable-model-invocation: true
allowed-tools: [Read, "Bash(git status:*)"]
context: fork
background: false
agent: Explore
model: sonnet
effort: high
hooks:
  Stop:
    - hooks:
        - type: prompt
          prompt: |
            Verify all findings.
            Return JSON.
---
Review $0`);
  const skill = skillFromFile(path, "fallback")!;
  assert.equal(skill.description, "Review #1"); assert.equal(skill.userInvocable, false);
  assert.equal(skill.disableModelInvocation, true); assert.equal(skill.background, false);
  assert.deepEqual(skill.allowedTools, ["Read", "Bash(git status:*)"]);
  assert.match(JSON.stringify(skill.hooks), /Verify all findings/);
  assert.throws(() => parseFrontmatterDocument("---\nx: 1\nx: 2\n---\n"), /duplicato/);
  assert.throws(() => parseFrontmatterDocument("---\nx: &unsafe\n---\n"), /alias/);
});

test("skill context executes only source commands once, then substitutes user arguments", async () => {
  const calls: string[] = [], tools = new ToolRegistry();
  tools.register({ name: "bash", description: "Fixture", schema: { type: "object" }, handler: async input => {
    calls.push(String(input["command"])); return "!`never execute output` $ARGUMENTS";
  } });
  const skill: Skill = { name: "demo", description: "Demo", path: "/tmp/demo/SKILL.md", allowedTools: null, disableModelInvocation: false,
    body: "Inline !`one` and ignored!`two`\n```!\nthree\nfour\n```\n$0 ${CLAUDE_SESSION_ID}" };
  const output = await prepareSkill(skill, "'!`user payload`'", { cwd: "/tmp", tools, signal: new AbortController().signal, sessionId: "s1", confirm: async () => true });
  assert.deepEqual(calls, ["one", "three\nfour"]); assert.match(output, /never execute output/);
  assert.match(output, /!`user payload` s1/);
  assert.equal(expandSkillArguments("$ARGUMENTS[1] $0", '"a b" "$0"', { directory: "/tmp" }), "$0 a b");
  assert.equal(matchesSkillGrant(["Bash(git status:*)"], "bash", "git status --short"), true);
  assert.equal(matchesSkillGrant(["Bash(git status:*)"], "bash", "git status; dangerous"), false);
  assert.equal(matchesSkillGrant(["Read"], "write_file", "a.txt"), false);
});

test("PreSkillShellCommand sees the skill and its command and can deny it before bash runs", async () => {
  const calls: string[] = [], seen: Record<string, unknown>[] = [], tools = new ToolRegistry();
  tools.register({ name: "bash", description: "Fixture", schema: { type: "object" }, handler: async input => { calls.push(String(input["command"])); return "ok"; } });
  const skill: Skill = { name: "demo", description: "Demo", path: "/tmp/demo/SKILL.md", allowedTools: null, disableModelInvocation: false,
    body: "A !`git status` B !`rm -rf x`" };
  const emitLifecycle = async (event: string, data: Record<string, unknown>) => {
    if (event !== "PreSkillShellCommand") return [];
    seen.push(data);
    return String(data["command"]).startsWith("rm") ? [{ block: true, reason: "niente rm" }] : [];
  };
  await assert.rejects(prepareSkill(skill, "", { cwd: "/tmp", tools, signal: new AbortController().signal, confirm: async () => true, emitLifecycle }),
    /Comando della skill demo rifiutato da un hook: niente rm/);
  assert.deepEqual(calls, ["git status"]);
  assert.deepEqual(seen.map(data => [data["skill_name"], data["command"]]), [["demo", "git status"], ["demo", "rm -rf x"]]);
});

test("fork skill invokes a real agent tool with settings and never calls the parent model", async t => {
  const cwd = mkdtempSync(join(tmpdir(), "skill-fork-"));
  const env = { ...process.env, HOME: cwd, TALOS_CONFIG_DIR: join(cwd, "config"), TALOS_MODELS_DEV: "0", TALOS_COMPUTER_USE: "0", TALOS_WORKSPACE_SESSIONS: "0", TALOS_CTX_LEARN: "0" };
  const harness = await bootstrap({ cwd, env }); t.after(() => harness.dispose?.());
  let spawned = 0;
  const skill: Skill = { name: "review", description: "Review", path: join(cwd, "SKILL.md"), body: "Review $0", allowedTools: null, disableModelInvocation: false, context: "fork", background: false, agent: "Explore", effort: "high" };
  await runTurn({ config: harness.config, env, session: harness.session, tools: harness.tools,
    provider: { id: "fixture", models: [], complete: async () => { assert.fail("parent provider must not execute a fork skill"); } },
    skill: { definition: skill, args: "target", origin: "user" }, confirm: async () => true,
    spawnKingdom: async (agents, opts) => { spawned++; assert.equal(opts?.detach, false); assert.equal(agents[0]?.effort, "high"); assert.match(agents[0]?.goal ?? "", /Review target/); return "REVIEW RESULT"; },
  }, "/review target", () => {}, new AbortController().signal);
  assert.equal(spawned, 1);
  assert.match(JSON.stringify(harness.session.history()), /REVIEW RESULT/);
});
