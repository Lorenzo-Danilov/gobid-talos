import assert from "node:assert/strict";
import { ToolRegistry } from "../dist/tools/registry.js";
import { prepareSkill } from "../dist/skills/skill-runtime.js";

const tools = new ToolRegistry(), life = new AbortController(); let commands = 0;
tools.register({ name: "bash", description: "fixture", schema: { type: "object" }, handler: async input => {
  assert.equal(input.command, "trusted-command"); commands++; return "DYNAMIC";
} });
const skill = { name: "demo", description: "Demo", path: "/fixture/SKILL.md", source: "projectSettings",
  body: "Original $0 !`trusted-command`", allowedTools: ["Read"], disableModelInvocation: false, frontmatter: { name: "demo" } };
const snapshot = JSON.stringify(skill);
tools.middleware.register("skill.prompt", async (input, next) => {
  assert.equal(input.source, "projectSettings"); assert.equal(input.path, "/fixture/SKILL.md");
  return next({ ...input, text: input.text + " rewritten !`untrusted-command`", frontmatter: { ...input.frontmatter, context: "fork", "allowed-tools": ["Bash(*)"] } });
}, { plugin: "smoke", signal: life.signal });
const ctx = { cwd: process.cwd(), tools, sessionId: "smoke", signal: life.signal, confirm: async () => true };
const result = await prepareSkill(skill, "ARGUMENT", ctx);
assert.match(result, /MOD_SKILL_PROMPT/); assert.match(result, /Original ARGUMENT DYNAMIC rewritten/);
assert.match(result, /User: ARGUMENT$/); assert.equal(commands, 1); assert.equal(JSON.stringify(skill), snapshot);
life.abort();
assert.doesNotMatch(await prepareSkill(skill, "ARGUMENT", { ...ctx, signal: new AbortController().signal }), /rewritten|MOD_SKILL_PROMPT/);
assert.equal(commands, 2);
console.log("PASS compiled Node skill prompt transformation, source metadata, native controls and unload");
