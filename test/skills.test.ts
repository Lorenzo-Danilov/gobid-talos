import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  discoverSkills,
  findSkill,
  skillsSystemBlock,
  renderSkillInvocation,
} from "../src/skills/skills.js";

function projectWithSkill(): string {
  const cwd = mkdtempSync(join(tmpdir(), "talos-skills-"));
  const dir = join(cwd, ".talos", "skills", "pdf-tools");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "SKILL.md"),
    `---\nname: pdf-tools\ndescription: Estrae testo e tabelle dai PDF\nallowed-tools: [read_file, bash]\n---\nUsa pdftotext per estrarre il contenuto.\n`,
  );
  return cwd;
}

test("discoverSkills: dir con SKILL.md + frontmatter", () => {
  const cwd = projectWithSkill();
  const skills = discoverSkills(cwd);
  const pdf = findSkill(skills, "pdf-tools");
  assert.ok(pdf);
  assert.equal(pdf?.description, "Estrae testo e tabelle dai PDF");
  assert.deepEqual(pdf?.allowedTools, ["read_file", "bash"]);
  assert.match(pdf?.body ?? "", /pdftotext/);
});

test("discoverSkills: .md singolo nella dir radice e' una skill", () => {
  const cwd = mkdtempSync(join(tmpdir(), "talos-skills-"));
  mkdirSync(join(cwd, ".talos", "skills"), { recursive: true });
  writeFileSync(
    join(cwd, ".talos", "skills", "lint.md"),
    `---\ndescription: Esegue il linter\n---\nLancia il linter del progetto.\n`,
  );
  const skills = discoverSkills(cwd);
  assert.ok(findSkill(skills, "lint"));
});

test("discoverSkills: disabled salta le dir radice ma carica extraPaths", () => {
  const cwd = projectWithSkill();
  const empty = discoverSkills(cwd, { disabled: true });
  assert.equal(empty.length, 0);
  const dir = join(cwd, ".talos", "skills", "pdf-tools");
  const loaded = discoverSkills(cwd, { disabled: true, extraPaths: [dir] });
  assert.ok(findSkill(loaded, "pdf-tools"));
});

test("skillsSystemBlock: progressive disclosure - solo nome+descrizione in XML", () => {
  const cwd = projectWithSkill();
  const skills = discoverSkills(cwd);
  const block = skillsSystemBlock(skills);
  assert.match(block, /<available-skills>/);
  assert.match(block, /name="pdf-tools"/);
  assert.match(block, /Estrae testo e tabelle dai PDF/);
  assert.doesNotMatch(block, /pdftotext/);
});

test("skillsSystemBlock: disable-model-invocation esclude dalla disclosure", () => {
  const cwd = mkdtempSync(join(tmpdir(), "talos-skills-"));
  mkdirSync(join(cwd, ".talos", "skills"), { recursive: true });
  writeFileSync(
    join(cwd, ".talos", "skills", "manual.md"),
    `---\ndescription: Solo su invocazione esplicita\ndisable-model-invocation: true\n---\ncorpo\n`,
  );
  const skills = discoverSkills(cwd);
  assert.equal(skillsSystemBlock(skills), "");
});

test("renderSkillInvocation: include corpo e args come User", () => {
  const cwd = projectWithSkill();
  const skill = findSkill(discoverSkills(cwd), "pdf-tools");
  const out = renderSkillInvocation(skill!, "estrai da report.pdf");
  assert.match(out, /# Skill: pdf-tools/);
  assert.match(out, /pdftotext/);
  assert.match(out, /User: estrai da report\.pdf/);
});

test("skillsSystemBlock: con una skill verify invita a lanciarla prima di un commit", () => {
  const base = { body: "b", path: "/x/SKILL.md", disableModelInvocation: false, allowedTools: null } as const;
  const withVerify = skillsSystemBlock([{ ...base, name: "verify", description: "verifica il progetto" }]);
  assert.match(withVerify, /prima di ogni commit/i);
  assert.match(withVerify, /\/skill:verify/);
  const without = skillsSystemBlock([{ ...base, name: "altro", description: "x" }]);
  assert.doesNotMatch(without, /prima di ogni commit/i);
  const hidden = skillsSystemBlock([{ ...base, name: "verify", description: "x", disableModelInvocation: true }, { ...base, name: "altro", description: "x" }]);
  assert.doesNotMatch(hidden, /prima di ogni commit/i);
});
