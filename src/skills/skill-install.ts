import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync, chmodSync } from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";
import { randomUUID } from "node:crypto";
import { pluginPath } from "../plugins/paths.js";
import { discoverSkills } from "./skills.js";
import { planSkill, skillRoot, type SkillScope } from "./skill-create.js";
import { homeDirFromEnv } from "../core/env-paths.js";

export function installSkill(source: string, cwd: string, env: NodeJS.ProcessEnv, scope: SkillScope, overwrite = false): { name: string; path: string; replaced: boolean } {
  const sourceStat = lstatSync(source);
  if (sourceStat.isSymbolicLink()) throw new Error("Link simbolici non supportati nelle skill");
  const sourceFile = sourceStat.isDirectory() ? pluginPath(source, "SKILL.md") : source;
  if (lstatSync(sourceFile).size > 512 * 1024) throw new Error("SKILL.md troppo grande");
  const skill = discoverSkills(cwd, { disabled: true, extraPaths: [sourceStat.isDirectory() ? source : sourceFile] })[0];
  if (!skill) throw new Error("Skill non valida: servono frontmatter description e istruzioni");
  const base = scope === "project" ? cwd : homeDirFromEnv(env);
  pluginPath(base, ".talos/skills");
  const root = skillRoot(scope, cwd, homeDirFromEnv(env));
  const plan = planSkill(root, { name: skill.name, description: skill.description, body: skill.body, overwrite });
  const insideSource = relative(source, root);
  if (sourceStat.isDirectory() && (!insideSource || !insideSource.startsWith(`..${sep}`) && insideSource !== ".." && !isAbsolute(insideSource)))
    throw new Error("La sorgente della skill contiene la destinazione; indica una cartella dedicata o il solo SKILL.md");
  mkdirSync(root, { recursive: true }); pluginPath(root, skill.name);
  const staging = join(root, `.import-${randomUUID()}`), backup = join(root, `.backup-${randomUUID()}`), replaced = existsSync(plan.dir);
  let files = 0, bytes = 0, moved = false, promoted = false;
  const copy = (from: string, to: string, depth: number) => {
    if (++files > 500 || depth > 12) throw new Error("Skill troppo grande o annidata");
    const stat = lstatSync(from);
    if (stat.isSymbolicLink()) throw new Error("Link simbolici non supportati nelle skill");
    if (stat.isDirectory()) {
      mkdirSync(to, { recursive: true });
      for (const file of readdirSync(from)) if (![".git", "node_modules", ".venv"].includes(file)) copy(join(from, file), join(to, file), depth + 1);
    } else {
      if (!stat.isFile() || (bytes += stat.size) > 20 * 1024 * 1024) throw new Error("Skill oltre il limite di 20 MiB o file speciale");
      copyFileSync(from, to); chmodSync(to, stat.mode & 0o777);
    }
  };
  try {
    if (sourceStat.isDirectory()) copy(source, staging, 0);
    else { mkdirSync(staging); writeFileSync(join(staging, "SKILL.md"), readFileSync(sourceFile), { mode: 0o600 }); }
    const markdown = join(staging, "SKILL.md"), original = readFileSync(markdown, "utf8");
    const normalized = original.replace(/^---\r?\n([\s\S]*?)\r?\n---/, (_match, head: string) =>
      `---\nname: ${skill.name}\n${head.split(/\r?\n/).filter(line => !/^\s*name\s*:/i.test(line)).join("\n")}\n---`);
    writeFileSync(markdown, normalized);
    if (!discoverSkills(cwd, { disabled: true, extraPaths: [join(staging, "SKILL.md")] }).length) throw new Error("Copia della skill non valida");
    if (replaced) { renameSync(plan.dir, backup); moved = true; }
    renameSync(staging, plan.dir); promoted = true;
    if (moved) rmSync(backup, { recursive: true, force: true });
    return { name: skill.name, path: join(plan.dir, "SKILL.md"), replaced };
  } catch (error) {
    if (moved && !promoted) renameSync(backup, plan.dir);
    throw error;
  } finally { rmSync(staging, { recursive: true, force: true }); }
}
