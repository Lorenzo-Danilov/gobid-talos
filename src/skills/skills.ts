import { companyKindOnly, managedPolicy } from "../core/managed-policy.js";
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
import { packageParts } from "./skill-folder.js";

export interface Skill {
  readonly source?: string;
  readonly frontmatter?: Readonly<Record<string, unknown>>;
  readonly frontmatterProblem?: string;
  readonly name: string;
  readonly description: string;
  readonly allowedTools: readonly string[] | null;
  readonly extensions?: readonly string[];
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

function namesList(value: unknown): readonly string[] {
  return (Array.isArray(value) ? value : typeof value === "string" ? value.split(/[\s,]+/) : []).filter((name): name is string => typeof name === "string" && !!name.trim()).map(name => name.trim()).slice(0, 20);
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
    const extensions = namesList(fm.fields["skill_extensions"] ?? fm.fields["skill-extensions"]);
    if (!description) return null;
    return {
      name,
      frontmatter: structuredClone(fm.fields),
      description: description.slice(0, 1024),
      allowedTools: fm.allowedTools ?? null,
      ...(extensions.length ? { extensions } : {}),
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

function skillFileName(path: string): string {
  const named = path.replace(/[\\/]+SKILL\.md$/i, "");
  return named.replace(/.*[\\/]/, "").replace(/\.md$/i, "");
}

export interface SkillDiscoveryOptions {
  readonly env?: NodeJS.ProcessEnv;
  readonly extraPaths?: readonly string[];
  readonly disabled?: boolean;
  readonly projectTrusted?: boolean;
}

export function discoverSkills(cwd: string, opts: SkillDiscoveryOptions = {}): readonly Skill[] {
  const byName = new Map<string, Skill>(), company = opts.env && companyKindOnly(opts.env, "skills") ? managedPolicy(opts.env).remoteSkills ?? [] : undefined;
  if (!opts.disabled) {
    for (const { name, description, body, url, userOnly } of approvedRemoteSkills(opts.env ?? process.env)) if (!company || company.includes(url))
      byName.set(name, { name, description, body, path: url, allowedTools: null, disableModelInvocation: userOnly, source: "remote" });
  }
  if (company) return [...byName.values()];
  if (!opts.disabled && !safeMode(opts.env)) {
    for (const root of globalRootDirs(opts.env)) discoverInRoot(root, byName, "userSettings");
    if (opts.projectTrusted !== false) {
      for (const root of projectRootDirs(cwd, opts.env)) discoverInRoot(root, byName, "projectSettings");
    }
  }
  for (const path of opts.extraPaths ?? []) {
    const file = path.toLowerCase().endsWith(".md") ? path : join(path, "SKILL.md");
    const skill = skillFromFile(file, skillFileName(path));
    if (skill) byName.set(skill.name, { ...skill, source: "flagSettings" });
  }
  return [...byName.values()];
}

export function findSkill(skills: readonly Skill[], name: string): Skill | undefined {
  return skills.find((s) => s.name === name);
}

function packageAttributes(skill: Skill): string {
  const { tools, workflows, waiting } = packageParts(skill);
  return (tools.length ? ` tools="${escapeXml(tools.join(", "))}"` : "") + (workflows.length ? ` workflows="${escapeXml(workflows.join(", "))}"` : "") + (waiting ? ' extensions="da attivare con skill_load"' : "");
}

export function skillsSystemBlock(skills: readonly Skill[]): string {
  const invocable = skills.filter((s) => !s.disableModelInvocation);
  if (!invocable.length) return "";
  const items = invocable
    .map((s) => `  <skill name="${escapeXml(s.name)}"${packageAttributes(s)}>${escapeXml(s.description)}</skill>`)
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
  "- una skill e' un pacchetto completo: istruzioni, script, strumenti (extensions) e procedure (workflows) nella stessa cartella. Quando ti crei un aiuto accorpa tutto li', invece di spargere estensioni e workflow separati; prima cerca una skill da ampliare.",
  "- extensions=[{name, code}]: strumenti da chiamare, o comandi e scorciatoie. code e' un modulo con export default api => api.registerTool({name, description, schema, handler}). Restano attivi anche ai prossimi avvii, dopo un solo consenso; un agente con la skill assegnata li riceve sempre.",
  "- workflows=[definizione oppure nome]: procedure a piu' comandi, stesso formato dello strumento workflow; un nome sposta nella skill un workflow gia' salvato. Compaiono in /workflow. Per aggiungerne uno a una skill esistente: workflow action=create con skill=<nome>.",
  "- dopo averla creata prova davvero strumento e workflow su un caso reale e correggi; dopo una modifica al codice skill_load attiva la versione nuova.",
  "- un'estensione gia' esistente entra in una skill con extensions_to_skill; skill_extensions: [nome] in SKILL.md collega invece un'estensione che resta dov'e'.",
  "- file di supporto (script, modelli) solo se servono davvero; mai segreti: usa variabili d'ambiente.",
  "- scope: project se la skill riguarda questo repository, user se vale ovunque; se non e' chiaro chiedilo con ask_user.",
  "- se esiste gia' una skill con quel nome, chiedi prima di sostituirla (overwrite=true).",
].join("\n");

export function renderSkillInvocation(skill: Skill, args: string): string {
  const head = `# Skill: ${skill.name}\n\n${expandSkillArguments(skill.body, args, { directory: skill.path.replace(/[\\/][^\\/]+$/, "") })}`;
  return args.trim() ? `${head}\n\nUser: ${args.trim()}` : head;
}
