import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { importSkills, skillImportSources, skillsAtPath } from "../src/skills/skill-import.js";
import { normalizeImportPath } from "../src/tui/import-path.js";
import { skillImportSummary } from "../src/tui/skill-import-menu.js";

function skillFile(dir: string, name: string, description = `Use ${name} when needed`): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "SKILL.md"), `---\nname: ${name}\ndescription: ${description}\n---\n\nSteps for ${name}.\n`);
}

function sandbox(t: { after(fn: () => void): void }) {
  const root = mkdtempSync(join(tmpdir(), "talos-skill-import-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = join(root, "home"), cwd = join(root, "project");
  mkdirSync(home, { recursive: true }); mkdirSync(cwd, { recursive: true });
  return { root, home, cwd, env: { HOME: home, USERPROFILE: home } as NodeJS.ProcessEnv };
}

test("sources list only the assistants that actually have skills, with user and project scope", t => {
  const { home, cwd, env } = sandbox(t);
  skillFile(join(home, ".claude", "skills", "review-pr"), "review-pr");
  skillFile(join(home, ".claude", "skills", "nested", "deploy"), "deploy");
  skillFile(join(cwd, ".agents", "skills", "lint"), "lint");
  mkdirSync(join(home, ".codex", "skills"), { recursive: true });
  const sources = skillImportSources(env, cwd);
  assert.deepEqual(sources.map(source => [source.app, source.scope, source.skills.map(skill => skill.name)]), [
    ["Claude Code", "user", ["deploy", "review-pr"]],
    ["Agents", "project", ["lint"]],
  ]);
});

test("import copies the whole skill folder, keeps existing names and reports invalid skills", t => {
  const { home, cwd, env } = sandbox(t);
  const source = join(home, ".claude", "skills", "review-pr");
  skillFile(source, "review-pr");
  writeFileSync(join(source, "checklist.md"), "- tests\n");
  skillFile(join(home, ".claude", "skills", "kept"), "kept");
  skillFile(join(cwd, ".talos", "skills", "kept"), "kept", "Local version");
  const skills = skillImportSources(env, cwd)[0]!.skills;
  const result = importSkills(skills, "project", cwd, env);
  assert.deepEqual(result, { imported: ["review-pr"], existing: ["kept"], failed: [] });
  assert.equal(readFileSync(join(cwd, ".talos", "skills", "review-pr", "checklist.md"), "utf8"), "- tests\n");
  assert.match(readFileSync(join(cwd, ".talos", "skills", "kept", "SKILL.md"), "utf8"), /Local version/);
  assert.ok(existsSync(join(source, "SKILL.md")), "the original stays in place");
  const user = importSkills(skills.filter(skill => skill.name === "kept"), "user", cwd, env);
  assert.deepEqual(user.imported, ["kept"]);
  assert.ok(existsSync(join(home, ".talos", "skills", "kept", "SKILL.md")));
  const lines = skillImportSummary(result, "project").join("\n");
  assert.match(lines, /\.talos\/skills: review-pr/);
  assert.match(lines, /kept/);
});

test("a path can be a SKILL.md, a skill folder, a folder of skills or a single markdown skill", t => {
  const { root, cwd, env } = sandbox(t);
  const folder = join(root, "shared");
  skillFile(join(folder, "one"), "one");
  skillFile(join(folder, "two"), "two");
  writeFileSync(join(root, "flat.md"), "---\ndescription: Flat skill\n---\n\nDo it.\n");
  assert.deepEqual(skillsAtPath(folder).map(skill => skill.name), ["one", "two"]);
  assert.deepEqual(skillsAtPath(join(folder, "one")).map(skill => skill.name), ["one"]);
  assert.deepEqual(skillsAtPath(join(folder, "one", "SKILL.md")).map(skill => skill.name), ["one"]);
  assert.deepEqual(skillsAtPath(join(root, "missing")), []);
  const flat = skillsAtPath(join(root, "flat.md"));
  assert.deepEqual(flat.map(skill => skill.name), ["flat"]);
  assert.deepEqual(importSkills(flat, "project", cwd, env).imported, ["flat"]);
  assert.ok(existsSync(join(cwd, ".talos", "skills", "flat", "SKILL.md")));
});

test("typed paths accept quotes, home shortcuts and Windows drives under WSL", () => {
  const env = { HOME: "/home/me" } as NodeJS.ProcessEnv;
  assert.equal(normalizeImportPath("\"~/.claude/skills\"", env, "/work", "linux"), "/home/me/.claude/skills");
  assert.equal(normalizeImportPath("skills/x", env, "/work", "linux"), "/work/skills/x");
  assert.equal(normalizeImportPath("C:\\Users\\me\\.claude\\skills", env, "/work", "linux"), "/mnt/c/Users/me/.claude/skills");
});
