import { createHash } from "node:crypto";
import { mkdirSync, statSync } from "node:fs";
import { basename, delimiter, dirname, isAbsolute, join, resolve } from "node:path";
import { readConfigObject, updateConfigObject } from "../core/config-storage.js";
import { talosConfigDir } from "../core/env-paths.js";
import { isRecord, recordOrEmpty } from "../core/values.js";
import type { McpConnectionConfig } from "./config.js";
import { normalizePromptCatalog, type McpPromptCommand } from "./prompt-commands.js";
import type { McpToolDefinition } from "./protocol.js";

export interface SavedCatalog { readonly tools: readonly McpToolDefinition[]; readonly prompts: readonly McpPromptCommand[]; readonly needsConnection: boolean; readonly instructions?: string }
export interface CatalogOwner { readonly name: string; readonly cwd: string; readonly config: McpConnectionConfig; readonly env: NodeJS.ProcessEnv }

const FRESH_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_ENTRIES = 50;
const MAX_BYTES = 1024 * 1024;
const cacheFile = (env: NodeJS.ProcessEnv): string => join(talosConfigDir(env), "mcp-tools-cache.json");
const accends = (value: string | undefined): boolean => ["1", "on", "true", "yes"].includes((value ?? "").trim().toLowerCase());

export function startsOnFirstUse(config: McpConnectionConfig, env: NodeJS.ProcessEnv): boolean {
  if (!config.command || config.authCommand || env["TALOS_NO_GLOBAL_CONFIG"] === "1" || /^ssh(?:\.exe)?$/i.test(basename(config.command))) return false;
  return (config.startup ?? (accends(env["TALOS_MCP_LAZY"]) ? "lazy" : "eager")) === "lazy";
}

const catalogKey = ({ name, cwd, config }: CatalogOwner): string => createHash("sha256").update(JSON.stringify([name, cwd, config])).digest("hex");

function programStamp({ config, cwd, env }: CatalogOwner): string {
  const base = config.cwd ?? cwd, command = config.command ?? "";
  const programs = isAbsolute(command) || /[\\/]/.test(command) ? [resolve(base, command)] : (env["PATH"] ?? "").split(delimiter).filter(Boolean).map(directory => join(directory, command));
  const stamp = (path: string): string | undefined => {
    try { const stat = statSync(path); return stat.isFile() ? [path, stat.size, stat.mtimeMs].join(":") : undefined; } catch { return undefined; }
  };
  const program = programs.reduce<string | undefined>((found, path) => found ?? stamp(path), undefined);
  return createHash("sha256").update(JSON.stringify([program, ...(config.args ?? []).slice(0, 64).map(arg => stamp(resolve(base, arg)))])).digest("hex");
}

export function readSavedCatalog(owner: CatalogOwner, now = Date.now()): SavedCatalog | undefined {
  try {
    const entry = recordOrEmpty(readConfigObject(cacheFile(owner.env))[catalogKey(owner)]), age = now - Number(entry["savedAt"]);
    if (!(age >= 0 && age < FRESH_MS) || entry["stamp"] !== programStamp(owner) || !Array.isArray(entry["tools"]) || !Array.isArray(entry["prompts"])) return undefined;
    const tools = entry["tools"].map((raw: unknown) => {
      const tool = recordOrEmpty(raw);
      if (typeof tool["name"] !== "string" || !/^[\w.-]{1,100}$/.test(tool["name"]) || typeof tool["description"] !== "string" || !isRecord(tool["inputSchema"])) throw new Error("Elenco salvato non valido");
      return { name: tool["name"], description: tool["description"], inputSchema: tool["inputSchema"] };
    });
    return { tools, prompts: normalizePromptCatalog(owner.name, entry["prompts"].map(recordOrEmpty)), needsConnection: entry["needsConnection"] === true,
      ...(typeof entry["instructions"] === "string" ? { instructions: entry["instructions"] } : {}) };
  } catch { return undefined; }
}

export function saveCatalog(owner: CatalogOwner, catalog: SavedCatalog, now = Date.now()): void {
  const key = catalogKey(owner), path = cacheFile(owner.env);
  const tools = catalog.tools.map(({ name, description, inputSchema }) => ({ name, description: description ?? "", inputSchema }));
  const entry = { savedAt: now, stamp: programStamp(owner), tools, prompts: catalog.prompts, needsConnection: catalog.needsConnection, ...(catalog.instructions ? { instructions: catalog.instructions } : {}) };
  const fits = JSON.stringify(entry).length <= MAX_BYTES;
  try {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    updateConfigObject(path, current => Object.fromEntries([...Object.entries(current).filter(([id, value]) => id !== key && now - Number(recordOrEmpty(value)["savedAt"]) < FRESH_MS).slice(1 - MAX_ENTRIES),
      ...(fits ? [[key, entry] as const] : [])]));
  } catch { return; }
}
