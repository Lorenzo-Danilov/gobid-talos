import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { createHash } from "node:crypto";
import { readConfigObject, updateConfigObject } from "../core/config-storage.js";
import { talosConfigDir } from "../core/env-paths.js";
import { safeMode } from "../core/safe-mode.js";
import type { ToolContext } from "../core/types.js";
import { errorText, recordOrEmpty } from "../core/values.js";
import type { ExtensionHost, SkillExtensionSource } from "../extensions/loader.js";
import { ToolRegistry } from "../tools/registry.js";
import { extensionFilesOf, packageParts, rememberActiveTools } from "./skill-folder.js";
import type { Skill } from "./skills.js";

const MAX_FILES = 200;
const packages = new WeakMap<ToolRegistry, SkillPackages>();

function folderFiles(folder: string): readonly string[] {
  const files = readdirSync(folder, { withFileTypes: true }).filter(entry => entry.name !== "node_modules")
    .flatMap(entry => entry.isDirectory() ? folderFiles(join(folder, entry.name)) : entry.isFile() ? [join(folder, entry.name)] : []);
  if (files.length > MAX_FILES) throw new Error(`troppi file nella cartella delle estensioni (massimo ${MAX_FILES})`);
  return files.sort();
}

function digestOf(files: readonly string[]): string {
  const folder = dirname(files[0]!), hash = createHash("sha256");
  for (const file of folderFiles(folder)) hash.update(relative(folder, file)).update("\0").update(readFileSync(file)).update("\0");
  return hash.digest("hex");
}

const approvalsFile = (env: NodeJS.ProcessEnv): string => join(talosConfigDir(env), "skill-extensions.json");

function approvedDigest(env: NodeJS.ProcessEnv, skill: Skill): unknown {
  try { return recordOrEmpty(readConfigObject(approvalsFile(env))["approved"])[skill.path]; } catch { return undefined; }
}

function approve(env: NodeJS.ProcessEnv, skill: Skill, digest: string): void {
  mkdirSync(talosConfigDir(env), { recursive: true, mode: 0o700 });
  updateConfigObject(approvalsFile(env), current => ({ version: 1, approved: { ...recordOrEmpty(current["approved"]), [skill.path]: digest } }));
}

export interface SkillPackageOptions {
  readonly tools: ToolRegistry;
  readonly host: ExtensionHost;
  readonly env: NodeJS.ProcessEnv;
  readonly skills: () => readonly Skill[];
  readonly refresh: () => void;
}

export class SkillPackages {
  private queue: Promise<unknown> = Promise.resolve();
  constructor(private readonly options: SkillPackageOptions) { packages.set(options.tools, this); }

  sync(): Promise<void> { return this.inOrder(() => this.load()); }

  trust(skillFile: string): Promise<void> {
    return this.inOrder(async () => {
      this.options.refresh();
      const skill = this.options.skills().find(item => item.path === skillFile), files = skill ? extensionFilesOf(skill) : [];
      if (skill && files.length) approve(this.options.env, skill, digestOf(files));
      await this.load();
    });
  }

  activate(skill: Skill, ctx: ToolContext): Promise<readonly string[]> {
    return this.inOrder(async () => {
      const files = extensionFilesOf(skill), digest = digestOf(files), { env, host } = this.options;
      if (approvedDigest(env, skill) !== digest) {
        ctx.guardToolCall?.({ type: "tool_call", id: "skill-extensions", name: "extensions_load", input: { skill: skill.name } });
        if (!await ctx.confirm("extensions_load", `Attiva le estensioni della skill ${skill.name}, da ora anche all'avvio: ${files.join(", ")}`, ctx.signal)) throw new Error("estensioni non autorizzate: la skill resta usabile come testo");
        ctx.signal.throwIfAborted();
        if (digestOf(files) !== digest) throw new Error("i file sono cambiati durante la conferma: ricarica la skill");
        approve(env, skill, digest);
      }
      await this.load();
      return host.inventory().filter(entry => entry.error && entry.id.startsWith(`skill:${skill.name}/`)).map(entry => `${basename(entry.path ?? entry.id)}: non caricata, ${entry.error}`);
    });
  }

  private inOrder<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work);
    this.queue = next.catch(() => {});
    return next;
  }

  private async load(): Promise<void> {
    const { env, host, tools, skills, refresh } = this.options;
    if (safeMode(env)) return;
    const current = skills(), sources: SkillExtensionSource[] = [];
    for (const skill of current) {
      try {
        const files = extensionFilesOf(skill), digest = files.length ? digestOf(files) : "";
        if (digest && approvedDigest(env, skill) === digest) sources.push(...files.map(path => ({ id: `skill:${skill.name}/${basename(path)}`, path, digest, scope: skill.source === "userSettings" ? "user" as const : "project" as const })));
      } catch (error) { host.logLine(`skill ${skill.name}: ${errorText(error)}`); }
    }
    await host.syncSkillExtensions(sources);
    const inventory = host.inventory();
    for (const skill of current) {
      const shared = (skill.extensions ?? []).map(name => host.resolveId(name));
      const names = inventory.filter(entry => entry.id.startsWith(`skill:${skill.name}/`) || shared.includes(entry.id)).flatMap(entry => entry.tools);
      tools.setSkillTools(skill.name, names);
      rememberActiveTools(skill, names);
    }
    refresh();
  }
}

export function skillPackagesOf(tools: ToolContext["tools"]): SkillPackages | undefined {
  return tools instanceof ToolRegistry ? packages.get(tools.root) : undefined;
}

export async function skillPackageNote(skill: Skill, ctx: ToolContext, assigned = false): Promise<string> {
  const notes: string[] = [], registry = ctx.tools instanceof ToolRegistry ? ctx.tools : undefined;
  if (extensionFilesOf(skill).length && !safeMode(ctx.env)) {
    try {
      const owner = skillPackagesOf(ctx.tools);
      if (!owner || !registry) throw new Error("questo host non puo' attivare le estensioni");
      if (!assigned && !registry.accepts("extensions_load") && packageParts(skill).waiting) throw new Error("questo agente non puo' attivare estensioni");
      notes.push(...await owner.activate(skill, ctx));
    } catch (error) { ctx.signal.throwIfAborted(); notes.push(errorText(error)); }
  }
  const tools = registry?.grantSkillTools(skill.name, assigned) ?? [], { workflows } = packageParts(skill);
  if (!tools.length && !workflows.length && !notes.length) return "";
  return ["\n\n## Nel pacchetto di questa skill",
    ...(tools.length ? [`- Strumenti attivi: ${tools.join(", ")}. Usali al posto dei passaggi manuali; i contratti si leggono per nome come per ogni altro strumento.`] : []),
    ...(workflows.length ? [`- Workflow pronti: ${workflows.join(", ")}. Si avviano con lo strumento workflow, action=run e il loro nome.`] : []),
    ...notes.map(note => `- Attenzione: ${note}`)].join("\n");
}
