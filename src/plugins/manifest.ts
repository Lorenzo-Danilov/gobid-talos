import { pluginMonitors, type PluginMonitor } from "./monitors.js";
import { inspectEnvironmentDeclarations, type EnvironmentDeclarations } from "./mod-environment-source.js";
import { inspectPromptRead } from "./mod-prompt-source.js";
import { HOOK_EVENTS, normalizeHookSpec, type HookSpec } from "../hooks/spec.js";
import { existsSync, lstatSync } from "node:fs";
import { basename, dirname, relative, resolve } from "node:path";
import { pluginFiles, pluginJson, pluginName, pluginPath } from "./paths.js";
import { parseTemplateFile, type PromptTemplate } from "../prompts/templates.js";
import { normalizeMcpConfig, type McpConnectionConfig } from "../mcp/config.js";
import { sanitizeText } from "../core/text-sanitize.js";
import { recordOrEmpty } from "../core/values.js";
import { optionalPluginDependencies, pluginEngines } from "./plugin-engines.js";

export interface PluginHook extends HookSpec {}
export interface PluginDescriptor {
  root: string; name: string; version: string; description: string; format: string;
  skills: readonly string[]; commands: readonly PromptTemplate[]; agents: readonly string[];
  hooks: readonly PluginHook[]; mcp: Readonly<Record<string, McpConnectionConfig>>;
  dependencies?: readonly import("./dependencies.js").PluginDependency[];
  engines?: Readonly<Record<string, string>>;
  settings?: Readonly<Record<string, unknown>>;
  outputStyles?: readonly string[];
  channels?: readonly { server: string; displayName: string; userConfig: Record<string, unknown> }[];
  monitors?: readonly PluginMonitor[];
  modules?: readonly string[];
  environment?: EnvironmentDeclarations;
  promptRead?: boolean;
  workflows?: readonly string[];
  bin?: string;
  lsp?: Readonly<Record<string, unknown>>;
  displayName?: string;
  startsDisabled?: true;
  entry?: string; userConfig: Record<string, unknown>; warnings: readonly string[];
}
const stringOrList = (value: unknown): string[] => typeof value === "string" ? [value] : Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
export function inspectPlugin(directory: string): PluginDescriptor {
  const root = resolve(directory);
  if (!lstatSync(root).isDirectory() || lstatSync(root).isSymbolicLink()) throw new Error("Seleziona una cartella plugin reale.");
  const locations = [["plugin.json", "Agent Plugins"], [".claude-plugin/plugin.json", "Claude Code"], [".codex-plugin/plugin.json", "Codex"], [".agent-plugin/plugin.json", "Agent Plugins"], [".talos-plugin/plugin.json", "Talos"]] as const;
  const location = locations.find(([path]) => existsSync(pluginPath(root, path)));
  if (!location && !["skills", "commands", "agents", "SKILL.md"].some(path => existsSync(pluginPath(root, path)))) throw new Error("Manifest o componenti plugin non trovati.");
  const format = location?.[1] ?? "Claude Code (layout)";
  const identity: Record<string, unknown> = location ? pluginJson(pluginPath(root, location[0])) : { name: basename(root) };
  const inlineOpenAI = recordOrEmpty(identity["extensions"])["com.openai"];
  const hasOpenAI = !!inlineOpenAI && typeof inlineOpenAI === "object" && !Array.isArray(inlineOpenAI);
  const openai = recordOrEmpty(inlineOpenAI);
  const overlay = location?.[0] === "plugin.json" && !hasOpenAI && existsSync(pluginPath(root, ".codex-plugin/plugin.json"))
    ? pluginJson(pluginPath(root, ".codex-plugin/plugin.json")) : openai;
  const manifest: Record<string, unknown> = { ...identity, ...overlay, name: identity["name"], version: identity["version"] ?? overlay["version"], description: identity["description"] ?? overlay["description"] };
  const name = pluginName(manifest["name"]);
  const warnings: string[] = [];
  const native = existsSync(pluginPath(root, ".talos-plugin/plugin.json")) ? pluginJson(pluginPath(root, ".talos-plugin/plugin.json")) : {};
  const paths = (key: string, fallback: string, additive = false) => [...new Set([...(manifest[key] === undefined || additive ? [fallback] : []), ...stringOrList(manifest[key]), ...stringOrList(native[key])])];
  const markdown = (key: string, fallback: string) => paths(key, fallback).flatMap(path => pluginFiles(root, path, file => file.endsWith(".md")));
  const bounded = (files: readonly string[]) => { for (const file of files) if (lstatSync(file).size > 512 * 1024) throw new Error("Componente Markdown troppo grande (massimo 512 KiB)."); return files; };
  const skills = [...new Set(paths("skills", "./skills", true).flatMap(path => pluginFiles(root, path, file => basename(file) === "SKILL.md")))];
  if (!skills.length && existsSync(pluginPath(root, "SKILL.md"))) skills.push(pluginPath(root, "SKILL.md"));
  bounded(skills);
  const commands = paths("commands", "./commands").flatMap(place => bounded(pluginFiles(root, place, file => file.endsWith(".md"))).flatMap(path => {
    const parsed = parseTemplateFile(path), inside = relative(pluginPath(root, place), path).split(/[\\/]/).slice(0, -1);
    return parsed ? [{ ...parsed, name: [...inside, parsed.name].join(":") }] : [];
  }));
  for (const [key, raw] of Object.entries(recordOrEmpty(manifest["commands"]))) {
    const value = recordOrEmpty(raw); const id = pluginName(key);
    const template = typeof value["source"] === "string" ? parseTemplateFile(pluginPath(root, value["source"])) : null;
    if (template) commands.push({ ...template, name: id, description: String(value["description"] ?? template.description) });
    else if (typeof value["content"] === "string") commands.push({ name: id, description: String(value["description"] ?? id), argumentHint: String(value["argumentHint"] ?? ""), body: value["content"], path: root });
    else warnings.push(`Comando ${key}: formato non supportato.`);
  }
  const hooks: PluginHook[] = [];
  const modules = new Set<string>(), hookFiles = new Set<string>();
  const supports = new Set<string>(HOOK_EVENTS);
  const readHooks = (value: unknown) => {
    if (typeof value === "string" && /\.(?:m?js|ts)$/.test(value)) { warnings.push("Modulo hook JavaScript dell’host: conservato, da convertire alla Extension API Talos."); return; }
    let map = recordOrEmpty(value);
    if (typeof value === "string") {
      const file = pluginPath(root, value);
      if (hookFiles.has(file)) return;
      hookFiles.add(file);
      const config = pluginJson(file);
      if (config["modules"] !== undefined && (!Array.isArray(config["modules"]) || config["modules"].some(item => typeof item !== "string"))) throw new Error("modules deve essere una lista di percorsi");
      for (const module of stringOrList(config["modules"])) {
        const path = pluginPath(root, relative(root, resolve(dirname(file), module)));
        if (!existsSync(path) || !lstatSync(path).isFile()) throw new Error("Modulo mod mancante o non valido");
        modules.add(path);
      }
      map = recordOrEmpty(config["hooks"]);
    }
    for (const [event, raw] of Object.entries(map)) {
      if (!supports.has(event)) { warnings.push(`Hook ${event}: evento non supportato, conservato senza eseguirlo.`); continue; }
      for (const group of Array.isArray(raw) ? raw : []) for (const rawHook of Array.isArray(recordOrEmpty(group)["hooks"]) ? recordOrEmpty(group)["hooks"] as unknown[] : []) {
        const hook = recordOrEmpty(rawHook);
        try { hooks.push(normalizeHookSpec({ ...hook, ...(!hook["onFailure"] && (!hook["type"] || ["command", "http"].includes(String(hook["type"]))) ? { onFailure: "continue" } : {}), matcher: recordOrEmpty(group)["matcher"] ?? "" }, event)); }
        catch (error) { warnings.push(`Hook ${event}: ${(error as Error).message}`); }

      }
    }
  };
  const defaultHooks = existsSync(pluginPath(root, "hooks/hooks.json"));
  if (defaultHooks && !(Array.isArray(manifest["hooks"]) ? manifest["hooks"] : [manifest["hooks"]]).includes("./hooks/hooks.json")) readHooks("./hooks/hooks.json");
  for (const hook of Array.isArray(manifest["hooks"]) ? manifest["hooks"] : manifest["hooks"] === undefined ? [] : [manifest["hooks"]]) readHooks(hook);
  const mcp: Record<string, McpConnectionConfig> = {};
  const addMcp = (value: unknown) => {
    let data = recordOrEmpty(value);
    if (typeof value === "string") {
      if (/^https?:/.test(value)) { warnings.push("MCP bundle remoto: importa una copia locale del pacchetto."); return; }
      data = pluginJson(pluginPath(root, value));
    }
    for (const [id, config] of Object.entries(recordOrEmpty(data["mcpServers"] ?? data))) {
      try {
        pluginName(id);
        const auth = recordOrEmpty(recordOrEmpty(recordOrEmpty(config)["extensions"])["com.openai"])["auth"];
        if (auth && recordOrEmpty(auth)["type"] !== "none" && !Object.keys(recordOrEmpty(recordOrEmpty(config)["headers"])).length)
          warnings.push(`MCP ${id}: autenticazione richiesta; completa l'accesso da /mcp, le credenziali dell'host originale non vengono importate.`);
        if (typeof recordOrEmpty(config)["headersHelper"] === "string" && /\$\{user_config\./.test(String(recordOrEmpty(config)["headersHelper"]))) throw new Error("user_config non consentito in headersHelper shell");
        mcp[id] = normalizeMcpConfig(config);
      }
      catch { warnings.push(`MCP ${id}: configurazione non supportata.`); }
    }
  };
  for (const fallback of [".mcp.json", "mcp.json"]) if (existsSync(pluginPath(root, fallback))) addMcp("./" + fallback);
  if (manifest["mcpServers"] !== undefined) for (const item of Array.isArray(manifest["mcpServers"]) ? manifest["mcpServers"] : [manifest["mcpServers"]]) addMcp(item);
  const dependencies: import("./dependencies.js").PluginDependency[] = [];
  if (manifest["dependencies"] !== undefined && !Array.isArray(manifest["dependencies"])) throw new Error("dependencies deve essere una lista");
  for (const raw of Array.isArray(manifest["dependencies"]) ? manifest["dependencies"].slice(0, 100) : []) {
    const data = recordOrEmpty(raw), spec = typeof raw === "string" ? raw : String(data["name"] ?? "");
    const [dependencyName, marketplace] = spec.split("@"); pluginName(dependencyName);
    dependencies.push({ name: dependencyName!, ...(marketplace || data["marketplace"] ? { marketplace: String(marketplace ?? data["marketplace"]) } : {}),
      ...(data["version"] ? { version: String(data["version"]) } : {}) });
  }
  for (const optional of optionalPluginDependencies(manifest["optionalDependencies"])) if (!dependencies.some(dependency => dependency.name === optional.name)) dependencies.push(optional);
  const engines = pluginEngines(manifest["engines"], warnings);
  const userConfig = { ...recordOrEmpty(manifest["userConfig"]) };
  const channels = (manifest["channels"] === undefined ? [] : Array.isArray(manifest["channels"]) ? manifest["channels"] : (() => { throw new Error("channels deve essere una lista"); })()).map(raw => {
    const channel = recordOrEmpty(raw), server = String(channel["server"] ?? "");
    if (!Object.hasOwn(mcp, server) || Object.keys(channel).some(key => !["server", "displayName", "userConfig"].includes(key))) throw new Error("Canale plugin non valido o server MCP mancante");
    if (channel["userConfig"] !== undefined && (!channel["userConfig"] || typeof channel["userConfig"] !== "object" || Array.isArray(channel["userConfig"]))) throw new Error("userConfig del canale non valido");
    const fields = recordOrEmpty(channel["userConfig"]);
    for (const [key, field] of Object.entries(fields)) { if (Object.hasOwn(userConfig, key) && JSON.stringify(userConfig[key]) !== JSON.stringify(field)) throw new Error("Configurazioni dei canali in conflitto: " + key); userConfig[key] = field; }
    return { server, displayName: String(channel["displayName"] ?? server), userConfig: fields };
  });
  for (const [key, raw] of Object.entries(userConfig)) if (recordOrEmpty(raw)["secret"] === true) userConfig[key] = { ...recordOrEmpty(raw), sensitive: true };
  const monitors = pluginMonitors(root, manifest["experimental"]);
  const workflows = [...new Set(paths("workflows", "./workflows").flatMap(path => pluginFiles(root, path, file => /\.m?js$/.test(file))))];
  const outputStyles = [...new Set(paths("outputStyles", "./output-styles").flatMap(path => pluginFiles(root, path, file => file.endsWith(".md"))))];
  bounded(outputStyles);
  const lsp: Record<string, unknown> = {};
  const readLsp = (source: unknown) => {
    const value = typeof source === "string" ? pluginJson(pluginPath(root, source)) : recordOrEmpty(source);
    for (const [key, config] of Object.entries(value)) { pluginName(key); lsp[key] = config; }
  };
  if (existsSync(pluginPath(root, ".lsp.json"))) readLsp("./.lsp.json");
  if (manifest["lspServers"] !== undefined) for (const source of Array.isArray(manifest["lspServers"]) ? manifest["lspServers"] : [manifest["lspServers"]]) readLsp(source);
  for (const field of ["apps", "hooksModule"])
    if (manifest[field] !== undefined) warnings.push(`${field}: componente specifico dell'host, conservato senza attivarlo.`);
  if (recordOrEmpty(manifest["experimental"])["themes"] !== undefined) warnings.push("experimental.themes: tema non ancora attivato da Talos");
  for (const path of [".app.json", "themes"])
    if (existsSync(pluginPath(root, path))) warnings.push(`${path}: componente specifico dell'host, non attivato da Talos.`);
  const settings = existsSync(pluginPath(root, "settings.json")) ? pluginJson(pluginPath(root, "settings.json")) : recordOrEmpty(manifest["settings"]);
  for (const key of Object.keys(settings)) if (!["agent", "outputStyle"].includes(key)) warnings.push(`settings.${key}: impostazione dell’host non attivata da Talos.`);
  const entry = typeof native["entry"] === "string" ? pluginPath(root, native["entry"]) : undefined;
  if (entry && !existsSync(entry)) throw new Error("Entry point Talos mancante.");

  const displayName = typeof manifest["displayName"] === "string" ? sanitizeText(manifest["displayName"]).replace(/\s+/g, " ").trim().slice(0, 80) : "";
  return { root, name, ...(displayName ? { displayName } : {}), ...(manifest["defaultEnabled"] === false ? { startsDisabled: true as const } : {}), version: String(manifest["version"] ?? "0.0.0"), description: String(manifest["description"] ?? "").slice(0, 2000), format, skills, commands,
    agents: bounded(markdown("agents", "./agents")), channels, monitors, modules: [...modules], ...(modules.size ? { environment: inspectEnvironmentDeclarations(root), promptRead: inspectPromptRead(root) } : {}), workflows, hooks, mcp, dependencies, ...(Object.keys(engines).length ? { engines } : {}), outputStyles, lsp, ...(existsSync(pluginPath(root, "bin")) ? { bin: pluginPath(root, "bin") } : {}), settings: existsSync(pluginPath(root, "settings.json")) ? pluginJson(pluginPath(root, "settings.json")) : recordOrEmpty(manifest["settings"]), entry, userConfig, warnings: [...new Set(warnings)] };
}
