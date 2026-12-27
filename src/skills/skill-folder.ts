import { existsSync, readdirSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import type { Skill } from "./skills.js";

export const SKILL_EXTENSIONS_DIR = "extensions";
export const SKILL_WORKFLOWS_DIR = "workflows";
export const EXTENSION_FILE = /\.(?:ts|js|mjs)$/;

export interface SkillFolder { readonly name: string; readonly path: string }

const projects = new Map<string, readonly SkillFolder[]>();
const activeTools = new Map<string, readonly string[]>();

export function skillFolder(skill: Pick<Skill, "path" | "source" | "pluginContext">): string | undefined {
  return skill.source === "remote" || skill.pluginContext || basename(skill.path) !== "SKILL.md" ? undefined : dirname(skill.path);
}

function filesIn(folder: string, accept: (name: string) => boolean): readonly string[] {
  if (!existsSync(folder)) return [];
  try { return readdirSync(folder, { withFileTypes: true }).filter(entry => entry.isFile() && accept(entry.name)).map(entry => entry.name).sort(); } catch { return []; }
}

export function extensionFilesOf(skill: Skill): readonly string[] {
  const folder = skillFolder(skill);
  return folder ? filesIn(join(folder, SKILL_EXTENSIONS_DIR), name => EXTENSION_FILE.test(name) && !name.endsWith(".d.ts")).map(name => join(folder, SKILL_EXTENSIONS_DIR, name)) : [];
}

export function workflowNamesIn(folder: string): readonly string[] {
  return filesIn(join(folder, SKILL_WORKFLOWS_DIR), name => name.endsWith(".json")).map(name => name.slice(0, -5));
}

export function rememberSkillFolders(cwd: string, skills: readonly Skill[]): void {
  projects.set(resolve(cwd), skills.flatMap(skill => { const path = skillFolder(skill); return path ? [{ name: skill.name, path }] : []; }));
}

export function skillFoldersOf(cwd: string): readonly SkillFolder[] { return projects.get(resolve(cwd)) ?? []; }

export function rememberActiveTools(skill: Skill, tools: readonly string[]): void {
  if (tools.length) activeTools.set(skill.path, tools); else activeTools.delete(skill.path);
}

export function packageParts(skill: Skill): { readonly tools: readonly string[]; readonly workflows: readonly string[]; readonly waiting: boolean } {
  const folder = skillFolder(skill), tools = activeTools.get(skill.path) ?? [];
  return { tools, workflows: folder ? workflowNamesIn(folder) : [], waiting: !tools.length && extensionFilesOf(skill).length > 0 };
}
