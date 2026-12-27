import { existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, normalize, relative, resolve, sep } from "node:path";
import { containsSecret } from "../core/project-memory.js";
import { collapseSpaces } from "../core/text.js";
import type { CommandWorkflow } from "../core/command-workflows.js";

export type SkillScope = "project" | "user";

export interface SkillFileInput {
  readonly path: string;
  readonly content: string;
}

export interface CreateSkillInput {
  readonly name: string;
  readonly description: string;
  readonly body: string;
  readonly allowedTools?: readonly string[];
  readonly files?: readonly SkillFileInput[];
  readonly extensions?: readonly { readonly name: string; readonly code: string }[];
  readonly workflows?: readonly CommandWorkflow[];
  readonly overwrite?: boolean;
}

export interface CreateSkillResult {
  readonly dir: string;
  readonly skillFile: string;
  readonly files: readonly string[];
  readonly replaced: boolean;
}

export class SkillCreateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SkillCreateError";
  }
}

const NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAX_FILES = 20;
const MAX_FILE_CHARS = 200_000;

export function skillRoot(scope: SkillScope, cwd: string, home = homedir()): string {
  return scope === "project" ? join(cwd, ".talos", "skills") : join(home, ".talos", "skills");
}

export function defaultSkillScope(cwd: string): SkillScope {
  let dir = resolve(cwd);
  for (;;) {
    if (existsSync(join(dir, ".git"))) return "project";
    const parent = dirname(dir);
    if (parent === dir) return "user";
    dir = parent;
  }
}

function yamlValue(value: string): string {
  return /^[\s"'>|&*!%@`#[{-]|: |\s#/.test(value) ? JSON.stringify(value) : value;
}

export function renderSkillFile(input: { name: string; description: string; body: string; allowedTools?: readonly string[] }): string {
  const head = ["---", `name: ${input.name}`, `description: ${yamlValue(input.description)}`];
  if (input.allowedTools?.length) head.push(`allowed-tools: [${input.allowedTools.join(", ")}]`);
  return [...head, "---", "", input.body.trim(), ""].join("\n");
}

function safeSupportPath(dir: string, raw: string): string {
  const clean = String(raw ?? "").trim().replaceAll("\\", "/");
  if (!clean || isAbsolute(clean) || /^[A-Za-z]:/.test(clean)) {
    throw new SkillCreateError(`percorso di supporto non valido "${raw}": usa un percorso relativo alla cartella della skill`);
  }
  const target = resolve(dir, normalize(clean));
  const rel = relative(dir, target);
  if (!rel || rel.startsWith("..") || isAbsolute(rel) || rel.split(sep).includes("..")) {
    throw new SkillCreateError(`percorso di supporto fuori dalla skill: ${raw}`);
  }
  if (rel.toLowerCase() === "skill.md") throw new SkillCreateError("SKILL.md si scrive con body, non fra i file di supporto");
  return target;
}

function extensionFiles(extensions: CreateSkillInput["extensions"]): readonly SkillFileInput[] {
  return (extensions ?? []).map(({ name, code }) => {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}(?:\.(?:ts|js|mjs))?$/.test(name)) throw new SkillCreateError(`nome estensione non valido "${name}"`);
    if (!/export\s+default|export\s*\{[^}]*\bas\s+default\b/.test(code)) throw new SkillCreateError(`l'estensione "${name}" deve avere export default api => { ... }`);
    return { path: `extensions/${/\.(?:ts|js|mjs)$/.test(name) ? name : name + ".mjs"}`, content: code };
  });
}

export function planSkill(root: string, input: CreateSkillInput): { dir: string; skill: string; files: readonly { abs: string; content: string }[] } {
  const name = collapseSpaces(input.name);
  if (!NAME_RE.test(name) || name.length > 64) {
    throw new SkillCreateError(`nome non valido "${name}": slug kebab-case (a-z, 0-9, trattini), max 64 caratteri`);
  }
  const description = collapseSpaces(input.description);
  if (!description) throw new SkillCreateError("description mancante: deve dire cosa fa la skill e QUANDO usarla");
  if (description.length > 1024) throw new SkillCreateError("description troppo lunga (max 1024 caratteri)");
  const body = String(input.body ?? "").trim();
  if (!body) throw new SkillCreateError("istruzioni mancanti: body e' il contenuto di SKILL.md dopo il frontmatter");
  const files = [...(input.files ?? []), ...extensionFiles(input.extensions), ...(input.workflows ?? []).map(workflow => ({ path: `workflows/${workflow.name}.json`, content: JSON.stringify(workflow, null, 2) + "\n" }))];
  if (files.length > MAX_FILES) throw new SkillCreateError(`troppi file di supporto (max ${MAX_FILES})`);
  const everything = [description, body, ...files.map((f) => String(f.content ?? ""))].join("\n");
  if (containsSecret(everything)) {
    throw new SkillCreateError("il contenuto sembra includere un segreto (chiave API, token, chiave privata): usa variabili d'ambiente");
  }
  const dir = join(root, name);
  if (existsSync(dir) && !input.overwrite) {
    throw new SkillCreateError(`la skill "${name}" esiste gia' in ${dir}: passa overwrite=true solo se l'utente vuole sostituirla`);
  }
  if (existsSync(dir) && !statSync(dir).isDirectory()) throw new SkillCreateError(`${dir} esiste e non e' una cartella`);
  const support = files.map((f) => {
    const content = String(f.content ?? "");
    if (content.length > MAX_FILE_CHARS) throw new SkillCreateError(`file di supporto troppo grande: ${f.path}`);
    return { abs: safeSupportPath(dir, f.path), content };
  });
  const allowedTools = (input.allowedTools ?? []).map(collapseSpaces).filter(Boolean);
  const skill = renderSkillFile({ name, description, body, ...(allowedTools.length ? { allowedTools } : {}) });
  return { dir, skill, files: support };
}

export function createSkill(root: string, input: CreateSkillInput): CreateSkillResult {
  const plan = planSkill(root, input);
  const replaced = existsSync(plan.dir);
  mkdirSync(plan.dir, { recursive: true });
  const skillFile = join(plan.dir, "SKILL.md");
  writeFileSync(skillFile, plan.skill, "utf8");
  for (const file of plan.files) {
    mkdirSync(dirname(file.abs), { recursive: true });
    writeFileSync(file.abs, file.content, "utf8");
  }
  return { dir: plan.dir, skillFile, files: plan.files.map((f) => f.abs), replaced };
}
