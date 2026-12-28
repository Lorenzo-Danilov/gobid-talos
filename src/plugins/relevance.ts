import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { runInNewContext } from "node:vm";
import { mutateConfigObject, readConfigObject } from "../core/config-storage.js";
import { talosConfigDir } from "../core/env-paths.js";
import { permissionGlob } from "../core/permission-glob.js";
import type { Message } from "../core/types.js";
import { recordOrEmpty } from "../core/values.js";

export interface PluginRelevance {
  readonly topic?: string; readonly cwd: readonly string[]; readonly cli: readonly string[]; readonly hosts: readonly string[]; readonly filesRead: readonly string[];
  readonly manifestDeps: readonly { readonly file: string; readonly pattern: string }[];
}
export interface SessionSignals { readonly folders: readonly string[]; readonly commands: ReadonlySet<string>; readonly hosts: ReadonlySet<string>; readonly files: readonly string[] }
export interface RelevantPlugin<Entry> { readonly entry: Entry; readonly topic: string; readonly reason: "folder" | "command" | "host" | "file" | "dependency" }

const MANIFEST_BYTES = 512 * 1024, REGEXP_MS = 50, DAY_MS = 86_400_000;
export const SUGGEST_AGAIN_MS = 7 * DAY_MS;
export const SUGGEST_TIMES = 3;
const FILE_TOOLS = new Set(["read_file", "write_file", "edit_file"]);
const slashes = (path: string): string => path.replaceAll("\\", "/");

function texts(value: unknown, count: number, length: number): readonly string[] | undefined {
  if (value === undefined) return [];
  return Array.isArray(value) && value.length <= count && value.every(item => typeof item === "string" && item.length > 0 && item.length <= length) ? value as string[] : undefined;
}

export function pluginRelevance(raw: unknown): PluginRelevance | undefined {
  const row = recordOrEmpty(raw), signals = recordOrEmpty(row["signals"]), topic = row["topic"];
  const cwd = texts(signals["cwd"], 10, 256), cli = texts(signals["cli"], 10, 64), hosts = texts(signals["hosts"], 20, 128), filesRead = texts(signals["filesRead"], 10, 256);
  const listed = signals["manifestDeps"] ?? [], manifests = Array.isArray(listed) && listed.length <= 10 ? listed.map(recordOrEmpty) : undefined;
  if (!cwd || !cli || !hosts || !filesRead || !manifests || topic !== undefined && (typeof topic !== "string" || topic.length > 64)) return undefined;
  if (!manifests.every(item => [item["file"], item["pattern"]].every(value => typeof value === "string" && value.length > 0 && value.length <= 256))) return undefined;
  if (![cwd, cli, hosts, filesRead, manifests].some(list => list.length)) return undefined;
  return { ...(topic ? { topic } : {}), cwd, cli, hosts: hosts.map(host => host.toLowerCase()), filesRead, manifestDeps: manifests.map(item => ({ file: String(item["file"]), pattern: String(item["pattern"]) })) };
}

function repositoryRoot(cwd: string): string | undefined {
  for (let folder = resolve(cwd); ; folder = dirname(folder)) {
    if (existsSync(join(folder, ".git"))) return folder;
    if (dirname(folder) === folder) return undefined;
  }
}

export function sessionSignals(history: readonly Message[], cwd: string): SessionSignals {
  const commands = new Set<string>(), hosts = new Set<string>(), files = new Set<string>(), root = repositoryRoot(cwd);
  for (const message of history) {
    if (message.role !== "assistant") continue;
    for (const part of message.content) {
      if (part.type !== "tool_call") continue;
      const direct = part.name === "execute" && part.input["mode"] === "call", name = direct ? String(part.input["tool"]) : part.name, input = direct ? recordOrEmpty(part.input["args"]) : part.input;
      if (FILE_TOOLS.has(name) && typeof input["path"] === "string") files.add(resolve(cwd, input["path"]));
      if (name !== "bash" || typeof input["command"] !== "string") continue;
      const words = input["command"].trim().split(/\s+/), first = words.find(word => word !== "sudo" && !/^[A-Za-z_]\w*=/.test(word));
      if (first) commands.add(first);
      for (const [, host] of input["command"].matchAll(/https?:\/\/(?:[^\s/@'"]*@)?([a-z0-9.-]+)/gi)) hosts.add(host!.toLowerCase());
    }
  }
  return { folders: [resolve(cwd), ...(root ? [relative(root, resolve(cwd))] : [])].map(slashes), commands, hosts, files: [...files] };
}

function matches(pattern: string, text: string, flags = ""): boolean {
  try { return runInNewContext("new RegExp(pattern, flags).test(text)", { pattern, flags, text }, { timeout: REGEXP_MS }) === true; } catch { return false; }
}

function dependsOn(files: readonly string[], { file, pattern }: { readonly file: string; readonly pattern: string }): boolean {
  return files.some(path => {
    if (!matches(file, path, "i")) return false;
    try { return statSync(path).size <= MANIFEST_BYTES && matches(pattern, readFileSync(path, "utf8")); } catch { return false; }
  });
}

function underFolder(pattern: string, folder: string): boolean {
  const base = slashes(pattern).toLowerCase().replace(/\/(?:\*\*)?$/, ""), text = folder.toLowerCase();
  return permissionGlob(base, text, true) || permissionGlob(base + "/**", text, true);
}

export function relevantPlugins<Entry extends { readonly label: string; readonly relevance?: unknown }>(entries: readonly Entry[], signals: SessionSignals): readonly RelevantPlugin<Entry>[] {
  return entries.flatMap(entry => {
    const wanted = pluginRelevance(entry.relevance);
    if (!wanted) return [];
    const reason = wanted.cwd.some(pattern => signals.folders.some(folder => underFolder(pattern, folder))) ? "folder" as const
      : wanted.cli.some(name => signals.commands.has(name)) ? "command" as const
      : wanted.hosts.some(host => signals.hosts.has(host)) ? "host" as const
      : wanted.filesRead.some(pattern => signals.files.some(file => permissionGlob(slashes(pattern).toLowerCase(), slashes(file).toLowerCase(), true))) ? "file" as const
      : wanted.manifestDeps.some(item => dependsOn(signals.files, item)) ? "dependency" as const : undefined;
    return reason ? [{ entry, reason, topic: wanted.topic ?? entry.label.split("-").map(word => word.slice(0, 1).toUpperCase() + word.slice(1)).join(" ") }] : [];
  });
}

export function takeSuggestion(env: NodeJS.ProcessEnv, name: string, now = Date.now()): boolean {
  const file = join(talosConfigDir(env), "plugin-suggestions.json"), seen = (data: Record<string, unknown>) => recordOrEmpty(data[name]);
  const due = (data: Record<string, unknown>): boolean => (Number(seen(data)["times"]) || 0) < SUGGEST_TIMES && now - (Number(seen(data)["at"]) || 0) >= SUGGEST_AGAIN_MS;
  if (!due(readConfigObject(file))) return false;
  mutateConfigObject(file, data => ({ ...data, [name]: { at: now, times: (Number(seen(data)["times"]) || 0) + 1 } }));
  return true;
}
