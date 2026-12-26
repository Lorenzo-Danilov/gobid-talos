import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { discoverSkills, findSkill } from "../src/skills/skills.js";
import { resourcesRequiringTrust, writeTrustDecision } from "../src/core/trust.js";
import { skillLoadTool, skillSearchTool } from "../src/tools/builtin.js";
import type { ToolContext } from "../src/core/types.js";

function fixture(t: TestContext) {
  const base = mkdtempSync(join(tmpdir(), "talos-agents-skills-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const home = join(base, "home"), cwd = join(base, "project");
  mkdirSync(home); mkdirSync(cwd);
  const env = { HOME: home, USERPROFILE: home, TALOS_CONFIG_DIR: join(base, "config") } as NodeJS.ProcessEnv;
  const skill = (root: string, name: string, body: string) => {
    mkdirSync(join(root, name), { recursive: true });
    writeFileSync(join(root, name, "SKILL.md"), `---\nname: ${name}\ndescription: Deploy helper ${name}\n---\n${body}\n`);
  };
  const ctx = (extra: Partial<ToolContext> = {}): ToolContext => ({ cwd, env, signal: new AbortController().signal, confirm: async () => false, ...extra });
  return { home, cwd, env, skill, ctx };
}

test("skills in .agents/skills are found for the user and for a trusted project", t => {
  const f = fixture(t);
  f.skill(join(f.home, ".agents/skills"), "personal", "user body");
  f.skill(join(f.cwd, ".agents/skills"), "shared", "project body");
  const trusted = discoverSkills(f.cwd, { env: f.env, projectTrusted: true });
  assert.equal(findSkill(trusted, "personal")?.source, "userSettings");
  assert.equal(findSkill(trusted, "shared")?.source, "projectSettings");
  assert.deepEqual(discoverSkills(f.cwd, { env: f.env, projectTrusted: false }).map(skill => skill.name), ["personal"]);
});

test("a Talos skill wins over an .agents skill with the same name", t => {
  const f = fixture(t);
  f.skill(join(f.cwd, ".agents/skills"), "release", "generic");
  f.skill(join(f.cwd, ".talos/skills"), "release", "for Talos");
  assert.match(findSkill(discoverSkills(f.cwd, { env: f.env, projectTrusted: true }), "release")!.body, /for Talos/);
});

test("a project with .agents/skills asks for trust and the skill tools respect the answer", async t => {
  const f = fixture(t);
  f.skill(join(f.cwd, ".agents/skills"), "shared", "project body");
  assert.deepEqual(resourcesRequiringTrust(f.cwd), [".agents/skills"]);
  const load = async (extra?: Partial<ToolContext>) => String(await skillLoadTool.handler({ name: "shared" }, f.ctx(extra)));
  const search = async (extra?: Partial<ToolContext>) => String(await skillSearchTool.handler({ query: "deploy helper" }, f.ctx(extra)));
  assert.doesNotMatch(await load(), /project body/);
  assert.doesNotMatch(await load({ projectTrusted: false }), /project body/);
  assert.doesNotMatch(await search(), /shared/);
  assert.match(await load({ projectTrusted: true }), /project body/);
  writeTrustDecision(f.env, f.cwd, "trust");
  assert.match(await load(), /project body/);
  assert.match(await search(), /shared/);
  assert.doesNotMatch(await load({ env: { ...f.env, TALOS_NO_SKILLS: "1" } }), /project body/);
});
