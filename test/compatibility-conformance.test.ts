import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { normalizeHookSpec } from "../src/hooks/spec.js";
import { inspectPlugin } from "../src/plugins/manifest.js";
import { skillFromFile, renderSkillInvocation } from "../src/skills/skills.js";
import { normalizePromptCatalog, resolvePromptCommand } from "../src/mcp/prompt-commands.js";

const fixture = JSON.parse(readFileSync(new URL("./compatibility-fixtures/claude-contract-2026-11-06.json", import.meta.url), "utf8"));
test("the versioned hook inventory distinguishes implemented events from explicit compatibility gaps", () => {
  assert.equal(fixture.historicalSnapshot, false);
  for (const row of fixture.hookEvents) {
    const create = () => normalizeHookSpec({ type: "command", command: "exit 0" }, row.event);
    if (row.supported) assert.equal(create().event, row.event);
    else assert.throws(create, /Evento hook non supportato/, row.event);
  }
});
test("a portable plugin fixture retains hook matchers, skill frontmatter and MCP transport configuration", () => {
  const root = mkdtempSync(join(tmpdir(), "compatibility-contract-"));
  for (const [name, text] of Object.entries(fixture.pluginFiles)) { const path = join(root, name); mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text as string); }
  const plugin = inspectPlugin(root);
  assert.equal(plugin.name, "contract-plugin"); assert.equal(plugin.version, "1.0.0");
  assert.equal(plugin.hooks[0]?.event, "PreToolUse"); assert.equal(plugin.hooks[0]?.matcher, "Bash");
  assert.equal(plugin.mcp.fixture?.command, "node"); assert.deepEqual(plugin.mcp.fixture?.args, ["server.js"]);
  const skill = skillFromFile(plugin.skills[0]!, "audit")!;
  assert.equal(skill.disableModelInvocation, true); assert.equal(skill.userInvocable, true); assert.equal(skill.context, "fork"); assert.equal(skill.agent, "Explore"); assert.equal(skill.effort, "high");
  assert.deepEqual(skill.allowedTools, ["Read", "Grep"]); assert.match(renderSkillInvocation(skill, "src"), /Audit src/);
});
test("canonical and legacy MCP prompt commands map the same declared positional arguments", () => {
  const prompt = fixture.prompt, catalog = normalizePromptCatalog(prompt.server, [prompt]);
  for (const command of ["company.api:inspect", "mcp__company_api__inspect"]) {
    const result = resolvePromptCommand(catalog, command, prompt.rawArguments)!;
    assert.equal(result.server, prompt.server); assert.equal(result.name, prompt.name); assert.deepEqual(result.arguments, prompt.expectedArguments);
    assert.throws(() => resolvePromptCommand(catalog, command, ""), /richiesto/);
  }
});
