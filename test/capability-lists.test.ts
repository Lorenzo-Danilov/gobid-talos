import test from "node:test";
import assert from "node:assert/strict";
import { skillList, mcpList } from "../src/tui/capability-lists.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { getLanguage, setLanguage } from "../src/tui/i18n.js";
import { builtinNames } from "../src/tui/commands.js";
import { liveCommandAllowed } from "../src/tui/live-command.js";
import type { Skill } from "../src/skills/skills.js";

test("skill inventory includes manual-only skills and respects disabled invocation commands", () => {
  const skills: Skill[] = [{ name: "review", description: "Review changes", path: "/project/review/SKILL.md",
    body: "Private instructions", allowedTools: null, disableModelInvocation: true }];
  const shown = skillList(skills, true).lines.join("\n");
  assert.match(shown, /Review changes/);
  assert.match(shown, /\/project\/review\/SKILL.md/);
  assert.match(shown, /\/skill:review/);
  assert.doesNotMatch(shown, /Private instructions/);
  const disabled = skillList(skills, false).lines.join("\n");
  assert.match(disabled, /Review changes/);
  assert.doesNotMatch(disabled, /\/skill:review/);
});

test("MCP inventory reads deferred and direct tools, groups both naming formats and follows removals", () => {
  const registry = new ToolRegistry();
  for (const name of ["bash", "mcp__docs__search", "docs.read", "mcp__team.example__list"]) {
    registry.register({ name, description: `Description ${name}`, schema: { type: "object" },
      handler: async () => { throw new Error("Listing must not execute tools"); } }, name.includes("__"));
  }
  const inventory = mcpList(registry);
  assert.match(inventory.title, /\(2\)/);
  const text = inventory.lines.join("\n");
  assert.match(text, /docs \(2 /);
  assert.match(text, /team.example \(1 /);
  assert.match(text, /Description mcp__docs__search/);
  assert.doesNotMatch(text, /bash/);
  registry.remove("mcp__team.example__list");
  assert.doesNotMatch(mcpList(registry).lines.join("\n"), /team.example/);
});

test("inventory commands are discoverable, available during work, and empty states are localized", () => {
  for (const command of ["skills", "mcp"]) {
    assert.ok(builtinNames().includes(command));
    assert.ok(liveCommandAllowed(`/${command}`));
  }
  const previous = getLanguage();
  try {
    const emptySkills = new Set<string>(), emptyMcp = new Set<string>();
    for (const language of ["it", "en", "es", "de"] as const) {
      setLanguage(language);
      emptySkills.add(skillList([], true).lines.join("\n"));
      emptyMcp.add(mcpList(new ToolRegistry()).lines.join("\n"));
    }
    assert.equal(emptySkills.size, 4);
    assert.equal(emptyMcp.size, 4);
  } finally { setLanguage(previous); }
});
