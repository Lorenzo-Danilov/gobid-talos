import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { normalizeHook } from "../hooks/definition.js";
import { hooksPath, readHooks } from "../hooks/store.js";
import { parseAgentFile } from "./agent-types.js";
import { CommandWorkflowStore } from "./command-workflows.js";
import { readConfigObject } from "./config-storage.js";
import { homeDirFromEnv, talosConfigDir } from "./env-paths.js";
import { parseFrontmatterDocument } from "./frontmatter.js";
import { inItalian, type Translator } from "./translator.js";
import { recordOrEmpty } from "./values.js";
import { discoverWorkflows } from "./workflows.js";

export type ConfigFileKind = "skill" | "agent" | "command" | "workflow" | "hook";

export interface BrokenConfigFile {
  readonly kind: ConfigFileKind;
  readonly path: string;
  readonly reason: string;
}

export interface ConfigFileAuditInput {
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  readonly trusted: boolean;
  readonly tr?: Translator;
}

const MAX_AGENT_BYTES = 64_000;
const MAX_AGENT_FILES = 200;
const MAX_DEPTH = 8;
const SKILL_NAME = /^[a-z0-9-]{1,64}$/;
const COMPANION = /^(?:readme|changelog|license|contributing|notice)\b/i;

const messageOf = (error: unknown): string => error instanceof Error ? error.message : String(error);
const startsFrontmatter = (raw: string): boolean => /^---\r?\n/.test(raw);
const closesFrontmatter = (raw: string): boolean => /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/.test(raw);

function names(dir: string): readonly string[] {
  try { return readdirSync(dir).sort(); } catch { return []; }
}

function isDirectory(path: string): boolean {
  try { return statSync(path).isDirectory(); } catch { return false; }
}

function readText(path: string, tr: Translator): { readonly raw: string } | { readonly reason: string } {
  try { return { raw: readFileSync(path, "utf8") }; }
  catch (error) { return { reason: tr("non si può leggere: {reason}", "cannot be read: {reason}", { reason: messageOf(error) }) }; }
}

function headerProblem(raw: string, tr: Translator): string | undefined {
  return startsFrontmatter(raw) && !closesFrontmatter(raw) ? tr("l'intestazione tra --- non è chiusa", "the header between --- is not closed") : undefined;
}

function skillProblem(path: string, main: boolean, tr: Translator): string | undefined {
  const file = readText(path, tr);
  if ("reason" in file) return file.reason;
  if (!main && !startsFrontmatter(file.raw)) return COMPANION.test(basename(path)) ? undefined : tr("manca l'intestazione con description", "the header with a description is missing");
  const header = headerProblem(file.raw, tr);
  if (header) return header;
  try {
    const { fields } = parseFrontmatterDocument(file.raw);
    if (typeof fields["description"] !== "string" || !fields["description"].trim()) return tr("manca la description", "the description is missing");
    if (typeof fields["name"] === "string" && !SKILL_NAME.test(fields["name"])) return tr("il nome {name} non è valido: viene usato quello del file", "the name {name} is not valid: the file name is used", { name: fields["name"].slice(0, 80) });
    return undefined;
  } catch (error) { return messageOf(error); }
}

function auditSkills(root: string, tr: Translator, depth = 0): BrokenConfigFile[] {
  return names(root).flatMap((entry): BrokenConfigFile[] => {
    const path = join(root, entry);
    if (isDirectory(path)) {
      const main = join(path, "SKILL.md");
      if (existsSync(main) || names(path).includes("SKILL.md")) return broken("skill", main, skillProblem(main, true, tr));
      const wrongCase = names(path).find((name) => name.toLowerCase() === "skill.md");
      if (wrongCase) return broken("skill", join(path, wrongCase), tr("il file deve chiamarsi SKILL.md", "the file must be called SKILL.md"));
      return depth < MAX_DEPTH ? auditSkills(path, tr, depth + 1) : [];
    }
    return entry.toLowerCase().endsWith(".md") ? broken("skill", path, skillProblem(path, false, tr)) : [];
  });
}

function agentProblem(path: string, tr: Translator): string | undefined {
  try {
    if (statSync(path).size > MAX_AGENT_BYTES) return tr("supera {count} KB", "is over {count} KB", { count: MAX_AGENT_BYTES / 1000 });
  } catch { }
  const file = readText(path, tr);
  if ("reason" in file) return file.reason;
  if (!startsFrontmatter(file.raw)) return COMPANION.test(basename(path)) ? undefined : tr("manca l'intestazione tra ---", "the header between --- is missing");
  const header = headerProblem(file.raw, tr);
  if (header) return header;
  try {
    return parseAgentFile(file.raw, basename(path).replace(/\.md$/, ""), "user") ? undefined : tr("il nome dell'agente non è valido", "the agent name is not valid");
  } catch (error) { return messageOf(error); }
}

function auditAgents(dir: string, tr: Translator): BrokenConfigFile[] {
  const files = names(dir).filter((name) => name.endsWith(".md"));
  return [
    ...files.slice(0, MAX_AGENT_FILES).flatMap((name) => broken("agent", join(dir, name), isDirectory(join(dir, name)) ? undefined : agentProblem(join(dir, name), tr))),
    ...(files.length > MAX_AGENT_FILES ? broken("agent", dir, tr("troppi file: se ne leggono solo {count}", "too many files: only {count} are read", { count: MAX_AGENT_FILES })) : []),
  ];
}

function commandProblem(path: string, tr: Translator): string | undefined {
  const file = readText(path, tr);
  if ("reason" in file) return file.reason;
  return headerProblem(file.raw, tr) ?? (file.raw.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, "").trim() ? undefined : tr("è vuoto", "is empty"));
}

function auditWorkflows(input: ConfigFileAuditInput): BrokenConfigFile[] {
  const commands = new CommandWorkflowStore(input.cwd, input.env);
  return [
    ...safely(() => commands.list().errors).map((error) => ({ path: join(commands.directory, error.split(": ")[0]!), reason: error.slice(error.indexOf(": ") + 2) })),
    ...safely(() => discoverWorkflows(input.cwd, input.env, input.trusted).errors).map((error) => {
      const [, path, reason] = /^(.*?\.m?js): (?:\w*Error: )?([\s\S]*)$/.exec(error) ?? [undefined, "", error];
      return { path: path!, reason: reason! };
    }),
  ].map((item) => ({ kind: "workflow" as const, ...item }));
}

function auditHooks(input: ConfigFileAuditInput, scope: "user" | "project"): BrokenConfigFile[] {
  try { readHooks(input.env, input.cwd, scope); return []; }
  catch (error) {
    let path = scope === "user" ? join(talosConfigDir(input.env), "hooks.json") : join(input.cwd, ".talos", "hooks.json");
    try {
      path = hooksPath(input.env, input.cwd, scope);
      const each = Object.entries(recordOrEmpty(readConfigObject(path)["hooks"])).flatMap(([id, value]) => {
        try { normalizeHook(value, id); return []; } catch (problem) { return broken("hook", path, `${id}: ${messageOf(problem)}`); }
      });
      if (each.length) return each;
    } catch { }
    return broken("hook", path, messageOf(error));
  }
}

function broken(kind: ConfigFileKind, path: string, reason: string | undefined): BrokenConfigFile[] {
  return reason ? [{ kind, path, reason }] : [];
}

function safely<T>(read: () => readonly T[]): readonly T[] {
  try { return read(); } catch { return []; }
}

export function auditConfigFiles(input: ConfigFileAuditInput): readonly BrokenConfigFile[] {
  const { cwd, env, trusted } = input, tr = input.tr ?? inItalian, home = homeDirFromEnv(env);
  const talos = (name: string): readonly string[] => [join(home, ".talos", "agent", name), join(home, ".talos", name), ...(trusted ? [join(cwd, ".talos", name)] : [])];
  const agentDirs = [join(home, ".claude", "agents"), join(talosConfigDir(env), "agents"), join(cwd, ".claude", "agents"), join(cwd, ".talos", "agents")];
  const found = [
    ...[...new Set(talos("skills"))].flatMap((dir) => auditSkills(dir, tr)),
    ...[...new Set(agentDirs)].flatMap((dir) => auditAgents(dir, tr)),
    ...[...new Set(talos("prompts"))].flatMap((dir) => names(dir).filter((name) => name.toLowerCase().endsWith(".md")).flatMap((name) => broken("command", join(dir, name), commandProblem(join(dir, name), tr)))),
    ...auditWorkflows(input),
    ...(["user", "project"] as const).flatMap((scope) => auditHooks(input, scope)),
  ];
  return found.filter((item, index) => found.findIndex((other) => other.path === item.path && other.reason === item.reason) === index);
}
