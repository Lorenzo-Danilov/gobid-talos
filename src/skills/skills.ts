import { FRONTMATTER_LIMIT, parseFrontmatterDocument } from "../core/frontmatter.js";
import { noteSkillProblem, skillHeaderProblem } from "./skill-problems.js";
import { expandSkillArguments } from "./skill-arguments.js";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { homeDirFromEnv } from "../core/env-paths.js";
import { safeMode } from "../core/safe-mode.js";
import { trustedInheritedSkillRoots } from "../core/inherited-skills.js";
import { escapeXml } from "../core/text.js";
import { approvedRemoteSkills } from "../core/remote-texts.js";

export interface Skill {
  readonly source?: string;
  readonly frontmatter?: Readonly<Record<string, unknown>>;
  readonly frontmatterProblem?: string;
  readonly name: string;
  readonly description: string;
  readonly allowedTools: readonly string[] | null;
  readonly disableModelInvocation: boolean;
  readonly body: string;
  readonly path: string;
  readonly userInvocable?: boolean;
  readonly argumentHint?: string;
  readonly context?: "fork";
  readonly background?: boolean;
  readonly agent?: string;
  readonly model?: string;
  readonly effort?: string;
  readonly hooks?: Record<string, unknown>;
  readonly pluginContext?: { readonly pluginName?: string; readonly root: string; readonly data: string; readonly options: Record<string, string> };
  readonly compatibilityWarnings?: readonly string[];
}

function parseSkillFrontmatter(raw: string) {
  const { fields, body } = parseFrontmatterDocument(raw);
  const allowed = fields["allowed-tools"] ?? fields["allowedTools"];
  const allowedTools = Array.isArray(allowed) ? allowed.filter((name): name is string => typeof name === "string")
    : typeof allowed === "string" ? allowed.match(/[^\s,()]+(?:\([^\r\n)]*\))?/g) ?? [] : undefined;
  return { fields, body, name: typeof fields["name"] === "string" ? fields["name"] : undefined,
    description: typeof fields["description"] === "string" ? fields["description"] : undefined,
    allowedTools, disableModelInvocation: fields["disable-model-invocation"] === true || fields["disableModelInvocation"] === true };
}

const NAME_RE = /^[a-z0-9-]{1,64}$/;

export function skillFromFile(path: string, fallbackName: string, fallbackDescription?: string): Skill | null {
  let raw: string | undefined;
  try {
    raw = readFileSync(path, "utf8");
    const problem = skillHeaderProblem(raw);
    noteSkillProblem(path, problem);
    if (problem && raw.length > FRONTMATTER_LIMIT) return null;
    const fm = parseSkillFrontmatter(raw);
    const name = fm.name && NAME_RE.test(fm.name) ? fm.name : fallbackName;
    const description = fm.description || fallbackDescription;
    if (!description) return null;
    return {
      name,
      frontmatter: structuredClone(fm.fields),
      description: description.slice(0, 1024),
      allowedTools: fm.allowedTools ?? null,
      disableModelInvocation: fm.disableModelInvocation ?? false,
      body: fm.body.replace(/^\s+/, ""),
      path,
      userInvocable: fm.fields["user-invocable"] !== false,
      ...(typeof fm.fields["background"] === "boolean" ? { background: fm.fields["background"] } : {}),
      ...(typeof fm.fields["argument-hint"] === "string" ? { argumentHint: fm.fields["argument-hint"] } : {}),
      ...(fm.fields["context"] === "fork" ? { context: "fork" as const } : {}),
      ...(typeof fm.fields["agent"] === "string" ? { agent: fm.fields["agent"] } : {}),
      ...(typeof fm.fields["model"] === "string" ? { model: fm.fields["model"] } : {}),
      ...(typeof fm.fields["effort"] === "string" ? { effort: fm.fields["effort"] } : {}),
      ...(fm.fields["hooks"] && typeof fm.fields["hooks"] === "object" && !Array.isArray(fm.fields["hooks"]) ? { hooks: fm.fields["hooks"] as Record<string, unknown> } : {}),
    };
  } catch (error) {
    if (raw !== undefined) noteSkillProblem(path, skillHeaderProblem(raw, error));
    return null;
  }
}

function globalRootDirs(env?: NodeJS.ProcessEnv): readonly string[] {
  const home = env ? homeDirFromEnv(env) : homedir();
  return [
    join(home, ".agents", "skills"),
    join(home, ".talos", "agent", "skills"),
    join(home, ".talos", "skills"),
  ];
}

export function folderSkillRoots(folder: string): readonly string[] {
  return [join(folder, ".agents", "skills"), join(folder, ".talos", "skills")];
}

function projectRootDirs(cwd: string, env?: NodeJS.ProcessEnv): readonly string[] {
  return [...trustedInheritedSkillRoots(cwd, env ?? process.env, env ? homeDirFromEnv(env) : homedir()), ...folderSkillRoots(cwd)];
}

function discoverInRoot(root: string, into: Map<string, Skill>, source: string): void {
  if (!existsSync(root)) return;
  let entries: string[];
  try {
    entries = readdirSync(root);
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = join(root, entry);
    let st;
    try {
      st = statSync(full);
    } catch {
      continue;
    }
    if (st.isFile() && entry.toLowerCase().endsWith(".md")) {
      const skill = skillFromFile(full, entry.replace(/\.md$/i, ""));
      if (skill) into.set(skill.name, { ...skill, source });
    } else if (st.isDirectory()) {
      const skillMd = join(full, "SKILL.md");
      if (existsSync(skillMd)) {
        const skill = skillFromFile(skillMd, entry);
        if (skill) into.set(skill.name, { ...skill, source });
      } else {
        discoverInRoot(full, into, source);
      }
    }
  }
}

export function skillsInRoot(root: string, source = "import"): readonly Skill[] {
  const found = new Map<string, Skill>();
  discoverInRoot(root, found, source);
  return [...found.values()];
}

export interface SkillDiscoveryOptions {
  readonly env?: NodeJS.ProcessEnv;
  readonly extraPaths?: readonly string[];
  readonly disabled?: boolean;
  readonly projectTrusted?: boolean;
}

export function discoverSkills(cwd: string, opts: SkillDiscoveryOptions = {}): readonly Skill[] {
  const byName = new Map<string, Skill>();
  if (!opts.disabled) {
    for (const { name, description, body, url, userOnly } of approvedRemoteSkills(opts.env ?? process.env))
      byName.set(name, { name, description, body, path: url, allowedTools: null, disableModelInvocation: userOnly, source: "remote" });
  }
  if (!opts.disabled && !safeMode(opts.env)) {
    for (const root of globalRootDirs(opts.env)) discoverInRoot(root, byName, "userSettings");
    if (opts.projectTrusted !== false) {
      for (const root of projectRootDirs(cwd, opts.env)) discoverInRoot(root, byName, "projectSettings");
    }
  }
  for (const path of opts.extraPaths ?? []) {
    const file = path.toLowerCase().endsWith(".md") ? path : join(path, "SKILL.md");
    const skill = skillFromFile(file, path.replace(/.*[\\/]/, "").replace(/\.md$/i, ""));
    if (skill) byName.set(skill.name, { ...skill, source: "flagSettings" });
  }
  return [...byName.values()];
}

export function findSkill(skills: readonly Skill[], name: string): Skill | undefined {
  return skills.find((s) => s.name === name);
}

export function skillsSystemBlock(skills: readonly Skill[]): string {
  const invocable = skills.filter((s) => !s.disableModelInvocation);
  if (!invocable.length) return "";
  const items = invocable
    .map((s) => `  <skill name="${escapeXml(s.name)}">${escapeXml(s.description)}</skill>`)
    .join("\n");
  const verify = invocable.some((s) => s.name === "verify")
    ? ["Prima di ogni commit lancia la skill verify (/skill:verify), tranne per commit di sola documentazione o soli test."]
    : [];
  return [
    "<available-skills>",
    "Capacita' on-demand. Per usarne una, leggi il file della skill o invoca /skill:<nome>.",
    ...verify,
    items,
    "</available-skills>",
  ].join("\n");
}

export const SKILL_AUTHORING_GUIDANCE = [
  "# Creare una skill",
  "Quando l'utente chiede di creare una skill (\"crea una skill per X\", \"fanne una skill\"), usa skill_create.",
  "Creala anche di tua iniziativa quando un procedimento si ripete e tornera' utile: scope=project, script fra i file di supporto, una frase all'utente, prova reale e poi uso.",
  "- description: una riga che dice cosa fa e QUANDO usarla, con le parole che l'utente userebbe per chiederla.",
  "- body: istruzioni concise e operative (passi, comandi, percorsi, verifiche); niente spiegazioni ovvie.",
  "- file di supporto (script, modelli) solo se servono davvero; mai segreti: usa variabili d'ambiente.",
  "- scope: project se la skill riguarda questo repository, user se vale ovunque; se non e' chiaro chiedilo con ask_user.",
  "- se esiste gia' una skill con quel nome, chiedi prima di sostituirla (overwrite=true).",
].join("\n");

export function renderSkillInvocation(skill: Skill, args: string): string {
  const head = `# Skill: ${skill.name}\n\n${expandSkillArguments(skill.body, args, { directory: skill.path.replace(/[\\/][^\\/]+$/, "") })}`;
  return args.trim() ? `${head}\n\nUser: ${args.trim()}` : head;
}
