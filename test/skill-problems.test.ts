import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { skillsInRoot } from "../src/skills/skills.js";
import { skillProblems } from "../src/skills/skill-problems.js";
import { runConfigDoctor } from "../src/core/config-doctor.js";

test("una skill con l'intestazione oltre 64 KB o rotta viene segnalata invece di sparire", t => {
  const root = mkdtempSync(join(tmpdir(), "talos-skill-problems-")); t.after(() => rmSync(root, { recursive: true, force: true }));
  const save = (name: string, text: string) => { mkdirSync(join(root, name), { recursive: true }); writeFileSync(join(root, name, "SKILL.md"), text); };
  save("buona", "---\ndescription: va bene\n---\n" + "x".repeat(200_000));
  save("enorme", "---\ndescription: d\nnote: " + "x".repeat(70_000) + "\n---\ncorpo"); save("aperta", "---\ndescription: d\ncorpo"); save("rotta", "---\ndescription: d\ndescription: e\n---\ncorpo"); save("senza", "solo testo");
  assert.deepEqual(skillsInRoot(root).map(skill => skill.name), ["buona"]);
  const mine = () => skillProblems().filter(problem => problem.path.startsWith(root)), reason = (name: string) => mine().find(problem => problem.path.includes(name))?.reason ?? "";
  assert.equal(mine().length, 3); assert.match(reason("enorme"), /64 KB/); assert.match(reason("aperta"), /non chiusa/); assert.match(reason("rotta"), /duplicato/);
  const findings = runConfigDoctor({ cwd: root, model: "m", providerConfigured: true, hookErrors: [], hookCount: 0, skills: [], instructionFiles: [], skillProblems: mine() });
  assert.equal(findings.filter(item => item.area === "skill" && item.level === "warn").length, 3);
  save("enorme", "---\ndescription: ora va\n---\ncorpo"); assert.ok(skillsInRoot(root).some(skill => skill.name === "enorme")); assert.equal(reason("enorme"), "");
});
