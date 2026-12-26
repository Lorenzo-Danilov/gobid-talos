import { errorText } from "../core/values.js";
import { existsSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { homeDirFromEnv } from "../core/env-paths.js";
import { skillFromFile, skillsInRoot, type Skill } from "./skills.js";
import { installSkill } from "./skill-install.js";
import { skillRoot, type SkillScope } from "./skill-create.js";

export type SkillImportScope = "user" | "project";

export interface SkillImportSource {
  readonly app: string;
  readonly scope: SkillImportScope;
  readonly root: string;
  readonly skills: readonly Skill[];
}

export interface SkillImportResult {
  readonly imported: readonly string[];
  readonly existing: readonly string[];
  readonly failed: readonly { readonly name: string; readonly error: string }[];
}

export function skillImportRoots(env: NodeJS.ProcessEnv, cwd: string): readonly Omit<SkillImportSource, "skills">[] {
  const home = homeDirFromEnv(env);
  const claude = env["CLAUDE_CONFIG_DIR"] || join(home, ".claude");
  const codex = env["CODEX_HOME"] || join(home, ".codex");
  const roots: Omit<SkillImportSource, "skills">[] = [
    { app: "Claude Code", scope: "user", root: join(claude, "skills") },
    { app: "Claude Code", scope: "project", root: join(cwd, ".claude", "skills") },
    { app: "Codex", scope: "user", root: join(codex, "skills") },
    { app: "Agents", scope: "user", root: join(home, ".agents", "skills") },
    { app: "Agents", scope: "project", root: join(cwd, ".agents", "skills") },
    { app: "Cursor", scope: "user", root: join(home, ".cursor", "skills") },
    { app: "Cursor", scope: "project", root: join(cwd, ".cursor", "skills") },
    { app: "OpenCode", scope: "user", root: join(home, ".config", "opencode", "skills") },
    { app: "OpenCode", scope: "project", root: join(cwd, ".opencode", "skills") },
    { app: "Gemini CLI", scope: "user", root: join(home, ".gemini", "skills") },
  ];
  const seen = new Set<string>();
  return roots.filter(source => {
    const key = resolve(source.root);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function skillImportSources(env: NodeJS.ProcessEnv, cwd: string): readonly SkillImportSource[] {
  return skillImportRoots(env, cwd)
    .filter(source => existsSync(source.root))
    .map(source => ({ ...source, skills: sortSkills(skillsInRoot(source.root)) }))
    .filter(source => source.skills.length > 0);
}

export function skillsAtPath(path: string): readonly Skill[] {
  if (!existsSync(path)) return [];
  const stat = statSync(path);
  if (stat.isFile()) {
    const skill = path.toLowerCase().endsWith(".md") ? skillFromFile(path, fallbackName(path)) : null;
    return skill ? [skill] : [];
  }
  if (!stat.isDirectory()) return [];
  const own = join(path, "SKILL.md");
  if (existsSync(own)) {
    const skill = skillFromFile(own, basename(path));
    return skill ? [skill] : [];
  }
  return sortSkills(skillsInRoot(path));
}

export function skillImportSourcePath(skill: Skill): string {
  return basename(skill.path) === "SKILL.md" ? dirname(skill.path) : skill.path;
}

export function importSkills(skills: readonly Skill[], scope: SkillScope, cwd: string, env: NodeJS.ProcessEnv): SkillImportResult {
  const root = skillRoot(scope, cwd, homeDirFromEnv(env));
  const imported: string[] = [], existing: string[] = [], failed: { name: string; error: string }[] = [];
  for (const skill of skills) {
    if (existsSync(join(root, skill.name))) { existing.push(skill.name); continue; }
    try {
      imported.push(installSkill(skillImportSourcePath(skill), cwd, env, scope).name);
    } catch (error) {
      failed.push({ name: skill.name, error: errorText(error) });
    }
  }
  return { imported, existing, failed };
}

function fallbackName(path: string): string {
  return basename(path).replace(/\.md$/i, "");
}

function sortSkills(skills: readonly Skill[]): readonly Skill[] {
  return [...skills].sort((a, b) => a.name.localeCompare(b.name));
}
