import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SkillCreateError, createSkill, defaultSkillScope, renderSkillFile, skillRoot } from "../src/skills/skill-create.js";
import { discoverSkills, findSkill } from "../src/skills/skills.js";
import { skillCreateTool } from "../src/tools/skill-tools.js";
import { skillLoadTool } from "../src/tools/builtin.js";
import type { ToolContext } from "../src/core/types.js";

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), "talos-skill-"));
}

const request = {
  name: "rilascio-npm",
  description: "Pubblica il pacchetto su npm: usala quando l'utente chiede di fare una release",
  body: "1. Aggiorna la versione.\n2. Esegui i test.\n3. npm publish.",
};

test("createSkill: scrive SKILL.md nel formato caricato da discoverSkills", () => {
  const cwd = tempDir();
  try {
    const root = skillRoot("project", cwd);
    const result = createSkill(root, { ...request, allowedTools: ["bash", "read_file"], files: [{ path: "scripts/check.sh", content: "echo ok\n" }] });
    assert.equal(result.replaced, false);
    assert.equal(readFileSync(join(root, "rilascio-npm", "scripts", "check.sh"), "utf8"), "echo ok\n");
    const skill = findSkill(discoverSkills(cwd, { projectTrusted: true }), "rilascio-npm");
    assert.ok(skill, "la skill deve essere scoperta");
    assert.equal(skill.description, request.description);
    assert.deepEqual(skill.allowedTools, ["bash", "read_file"]);
    assert.match(skill.body, /npm publish/);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("createSkill: valida prima di scrivere e non sovrascrive senza overwrite", () => {
  const root = tempDir();
  try {
    assert.throws(() => createSkill(root, { ...request, name: "Rilascio NPM" }), SkillCreateError);
    assert.throws(() => createSkill(root, { ...request, description: " " }), /description/);
    assert.throws(() => createSkill(root, { ...request, body: "" }), /istruzioni/);
    assert.throws(() => createSkill(root, { ...request, files: [{ path: "../fuori.txt", content: "x" }] }), /fuori dalla skill/);
    assert.throws(() => createSkill(root, { ...request, files: [{ path: "/etc/passwd", content: "x" }] }), /relativo/);
    assert.throws(() => createSkill(root, { ...request, files: [{ path: "SKILL.md", content: "x" }] }), /SKILL\.md/);
    assert.throws(() => createSkill(root, { ...request, body: "export OPENAI=sk-proj-abcdefghijklmnopqrstuvwxyz123" }), /segreto/);
    assert.equal(existsSync(join(root, "rilascio-npm")), false, "nessuna scrittura parziale");
    createSkill(root, request);
    assert.throws(() => createSkill(root, request), /esiste gia'/);
    assert.equal(createSkill(root, { ...request, body: "nuovo", overwrite: true }).replaced, true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("renderSkillFile: quota la description solo se serve", () => {
  assert.match(renderSkillFile({ name: "a", description: "semplice", body: "b" }), /\ndescription: semplice\n/);
  assert.match(renderSkillFile({ name: "a", description: "usa: quando", body: "b" }), /\ndescription: "usa: quando"\n/);
});

test("defaultSkillScope: progetto dentro un repo git, altrimenti utente", () => {
  const root = tempDir();
  try {
    const repo = join(root, "repo");
    mkdirSync(join(repo, ".git"), { recursive: true });
    mkdirSync(join(repo, "src"), { recursive: true });
    assert.equal(defaultSkillScope(join(repo, "src")), "project");
    assert.equal(skillRoot("user", repo, "/home/x"), join("/home/x", ".talos", "skills"));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

function ctxFor(cwd: string, answer: boolean, seen: string[]): ToolContext {
  return {
    cwd, projectTrusted: true,
    signal: new AbortController().signal,
    confirm: async (action, detail) => { seen.push(`${action} ${detail}`); return answer; },
  };
}

function out(result: unknown): { text: string; isError: boolean } {
  if (typeof result === "string") return { text: result, isError: false };
  const r = result as { output?: string; isError?: boolean };
  return { text: String(r.output ?? ""), isError: r.isError === true };
}

test("skill_create: chiede conferma, crea nel progetto e skill_load la trova subito", async () => {
  const cwd = tempDir();
  try {
    const seen: string[] = [];
    const denied = out(await skillCreateTool.handler({ ...request, scope: "project" }, ctxFor(cwd, false, seen)));
    assert.equal(denied.isError, true);
    assert.equal(existsSync(join(cwd, ".talos", "skills", "rilascio-npm")), false);
    const created = out(await skillCreateTool.handler({ ...request, scope: "project" }, ctxFor(cwd, true, seen)));
    assert.equal(created.isError, false, created.text);
    assert.match(created.text, /skill creata \(project\)/);
    assert.match(seen[0] ?? "", /^skill_create project: .*rilascio-npm[\\/]SKILL\.md$/);
    const loaded = out(await skillLoadTool.handler({ name: "rilascio-npm" }, ctxFor(cwd, true, seen)));
    assert.match(loaded.text, /# Skill: rilascio-npm/);
    const bad = out(await skillCreateTool.handler({ ...request, scope: "altrove" }, ctxFor(cwd, true, seen)));
    assert.equal(bad.isError, true);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("harness: una skill creata in sessione entra nel registro e nel system prompt", async () => {
  const { bootstrap } = await import("../src/core/bootstrap.js");
  const root = tempDir();
  const cwd = join(root, "workspace");
  const home = join(root, "home");
  mkdirSync(cwd);
  const env: NodeJS.ProcessEnv = {
    HOME: home, USERPROFILE: home, TALOS_CONFIG_DIR: join(home, ".talos"),
    TALOS_NO_GLOBAL_CONFIG: "1", TALOS_DEFAULT_TRUST: "trust",
    TALOS_WORKSPACE_SESSIONS: "0", TALOS_CTX_LEARN: "0",
  };
  const harness = await bootstrap({ cwd, env });
  try {
    assert.match(harness.config.system, harness.tools.compact ? /# Skill, plugin, MCP e hook/ : /# Creare una skill/);
    assert.equal(findSkill(harness.skills, "skill-di-prova"), undefined);
    createSkill(skillRoot("project", cwd), { ...request, name: "skill-di-prova" });
    const reloaded = harness.reloadSkills();
    assert.ok(findSkill(reloaded, "skill-di-prova"));
    assert.ok(findSkill(harness.skills, "skill-di-prova"));
    assert.match(harness.config.system, /<skill name="skill-di-prova">/);
    const before = harness.config.system;
    harness.reloadSkills();
    assert.equal(harness.config.system, before, "nessun cambiamento senza nuove skill");
  } finally {
    harness.dispose?.();
    rmSync(root, { recursive: true, force: true });
  }
});
