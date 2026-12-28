import { readdirSync } from "node:fs";
import { companyKindOnly, companyPluginFolders } from "../core/managed-policy.js";
import { pluginVersionInUse, withPluginCacheLock } from "./version-lifecycle.js";
import { pinnedPluginVersions } from "./version-pins.js";
import { cachedPluginVersion } from "./version-cache.js";
import { scopedPluginRecords } from "./scopes.js";
import { normalizePluginOptions } from "./options.js";
import { copyPluginDirectory, pluginDigest } from "./files.js";
import { readPluginSecrets, savePluginSecrets } from "./secrets.js";
import { resolvePluginDependencies } from "./dependencies.js";
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { readConfigObject, updateConfigObject } from "../core/config-storage.js";
import { inspectPlugin, type PluginDescriptor } from "./manifest.js";
import { pluginName, pluginPath, pluginsRoot, pluginsSettingsFile } from "./paths.js";
import { recordOrEmpty } from "../core/values.js";
export interface InstalledPlugin { name: string; enabled: boolean; source: string; installedAt: number; options: Record<string, string>; scope?: "user" | "project" | "local"; digest?: string; error?: string }
export function installedPluginRoot(env: NodeJS.ProcessEnv, name: string): string {
  pluginName(name);
  const row = recordOrEmpty(recordOrEmpty(readConfigObject(pluginsSettingsFile(env))["plugins"])[name]);
  const scoped = recordOrEmpty(scopedPluginRecords(env)[name]);
  if (scoped["pinnedDigest"] !== undefined || scoped["pinnedVersion"] !== undefined) return cachedPluginVersion(env, name, String(scoped["pinnedDigest"]), String(scoped["pinnedVersion"]));
  const path = row["root"];
  if (typeof path === "string" && !path.startsWith(`.versions/${name}/`)) throw new Error("Percorso della versione plugin non valido");
  return pluginPath(pluginsRoot(env), typeof path === "string" ? path : name);
}
export function installedPlugins(env: NodeJS.ProcessEnv): readonly InstalledPlugin[] {
  if (env["TALOS_NO_GLOBAL_CONFIG"] === "1") return [];
  const raw = recordOrEmpty(readConfigObject(pluginsSettingsFile(env))["plugins"]), scoped = scopedPluginRecords(env);
  return [...new Set([...Object.keys(raw), ...Object.keys(scoped)])].flatMap(name => {
    const value = raw[name];
    if (!Object.hasOwn(raw, name) && !Object.hasOwn(recordOrEmpty(scoped[name]), "pinnedDigest")) return [];
    try { pluginName(name); const override = recordOrEmpty(scoped[name]), row = { ...recordOrEmpty(value), ...override };
      let secrets: Record<string, string> = {}, secretError: string | undefined;
      try { if (Object.hasOwn(raw, name)) secrets = readPluginSecrets(env, name); } catch { secretError = "Archivio segreti del plugin non disponibile: ripristina il backend prima di attivare il plugin"; }
      const fields = Object.keys(secrets).length ? inspectPlugin(installedPluginRoot(env, name)).userConfig : {};
      const protectedValues = Object.fromEntries(Object.entries(secrets).filter(([key]) => recordOrEmpty(fields[key])["sensitive"] === true));
      return [{ name, ...(secretError || typeof override["error"] === "string" ? { error: secretError ?? String(override["error"]) } : {}), enabled: row["enabled"] === true, source: String(row["versionSource"] ?? row["source"] ?? ""), digest: String(row["pinnedDigest"] ?? row["digest"] ?? ""), installedAt: Number(row["installedAt"]) || 0,
      scope: (override["scope"] ?? "user") as "user" | "project" | "local",
      options: { ...Object.fromEntries(Object.entries(recordOrEmpty(recordOrEmpty(value)["options"])).filter((entry): entry is [string, string] => typeof entry[1] === "string")), ...protectedValues, ...Object.fromEntries(Object.entries(recordOrEmpty(override["options"])).filter((entry): entry is [string, string] => typeof entry[1] === "string")) } }]; }
    catch { return []; }
  });
}
export function updatePlugin(env: NodeJS.ProcessEnv, name: string, patch: Partial<Pick<InstalledPlugin, "enabled" | "options">>): void {
  pluginName(name);
  if (patch.options) {
    const definition = inspectPlugin(installedPluginRoot(env, name));
    patch = { ...patch, options: normalizePluginOptions(definition.userConfig, patch.options, false) };
    const plugin = definition, privateValues = { ...readPluginSecrets(env, name) }, publicValues = { ...patch.options };
    for (const [key, raw] of Object.entries(plugin.userConfig)) if (recordOrEmpty(raw)["sensitive"] === true && Object.hasOwn(publicValues, key)) {
      privateValues[key] = publicValues[key]!; delete publicValues[key];
    }
    if (Object.keys(privateValues).length) savePluginSecrets(env, name, privateValues);
    patch = { ...patch, options: publicValues };
  }
  updateConfigObject(pluginsSettingsFile(env), current => {
    const plugins = { ...recordOrEmpty(current["plugins"]) };
    if (!Object.hasOwn(plugins, name)) throw new Error("Plugin non installato.");
    return { ...current, plugins: { ...plugins, [name]: { ...recordOrEmpty(plugins[name]), ...patch } } };
  });
}
export function migratePluginConfigSecrets(env: NodeJS.ProcessEnv): void {
  const raw = recordOrEmpty(readConfigObject(pluginsSettingsFile(env))["plugins"]);
  for (const [name, item] of Object.entries(raw)) {
    const options = recordOrEmpty(recordOrEmpty(item)["options"]);
    if (!Object.keys(options).length) continue;
    try {
      const plugin = inspectPlugin(installedPluginRoot(env, name));
      if (Object.entries(plugin.userConfig).some(([key, field]) => recordOrEmpty(field)["sensitive"] === true && Object.hasOwn(options, key)))
        updatePlugin(env, name, { options: { ...Object.fromEntries(Object.entries(options).filter((row): row is [string, string] => typeof row[1] === "string")), ...readPluginSecrets(env, name) } });
    } catch { }
  }
}
export function installPlugin(env: NodeJS.ProcessEnv, source: string, enabled = true, provenance?: string): PluginDescriptor {
  if (env["TALOS_NO_GLOBAL_CONFIG"] === "1") throw new Error("Configurazione globale disattivata.");
  const plugin = inspectPlugin(source), root = pluginsRoot(env);
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const target = join(root, plugin.name), staging = join(root, `.staging-${randomUUID()}`);
  if (existsSync(target) || installedPlugins(env).some(item => item.name === plugin.name)) throw new Error("Plugin già installato. Disinstallalo prima di importare un'altra versione.");
  let renamed = false;
  try {
    copyPluginDirectory(plugin.root, staging); inspectPlugin(staging); renameSync(staging, target); renamed = true;
    updateConfigObject(pluginsSettingsFile(env), current => ({ ...current, plugins: { ...recordOrEmpty(current["plugins"]), [plugin.name]: {
      name: plugin.name, enabled, source: provenance ?? plugin.root, installedAt: Date.now(), options: {}, digest: pluginDigest(target),
    } } }));
  } catch (error) { rmSync(staging, { recursive: true, force: true }); if (renamed) rmSync(target, { recursive: true, force: true }); throw error; }
  return inspectPlugin(target);
}
export function uninstallPlugin(env: NodeJS.ProcessEnv, name: string): void {
  return withPluginCacheLock(env, () => {
  pluginName(name);
  if (pluginVersionInUse(env, name)) throw new Error("Plugin usato da un processo o worker attivo: conserva i file finché la conversazione non viene chiusa");
  if (pinnedPluginVersions(env, name).length) throw new Error("Plugin usato da scope di progetto: rimuovi prima le selezioni dagli scope; le versioni restano disponibili");
  savePluginSecrets(env, name, null);
  updateConfigObject(pluginsSettingsFile(env), current => { const plugins = { ...recordOrEmpty(current["plugins"]) }; delete plugins[name]; return { ...current, plugins }; });
  const target = pluginPath(pluginsRoot(env), name);
  rmSync(pluginPath(pluginsRoot(env), ".versions/" + name), { recursive: true, force: true });
  rmSync(target, { recursive: true, force: true });
  });
}
export const companyRecord = (name: string, folder: string): InstalledPlugin => ({ name, enabled: true, source: "dir:" + folder, installedAt: 0, options: {} });
export function activePlugins(env: NodeJS.ProcessEnv): readonly { record: InstalledPlugin; plugin: PluginDescriptor }[] {
  const company = new Map(companyPluginFolders(env).flatMap(folder => { try { return [[inspectPlugin(folder).name, folder] as const]; } catch { return []; } }));
  const own = companyKindOnly(env, "plugins") ? [] : installedPlugins(env).filter(record => !company.has(record.name));
  return resolvePluginDependencies([...own, ...[...company].map(([name, folder]) => companyRecord(name, folder))], name => inspectPlugin(company.get(name) ?? installedPluginRoot(env, name))).ordered;
}
export function scaffoldPlugin(destination: string, name: string, description: string, instructions: string, native = false): PluginDescriptor {
  pluginName(name);
  if (existsSync(destination)) throw new Error("La cartella esiste già: scegli una destinazione nuova.");
  if (!description.trim() || !instructions.trim()) throw new Error("Descrizione e istruzioni sono obbligatorie.");
  const write = (path: string, value: string) => { const target = join(destination, path); mkdirSync(join(target, ".."), { recursive: true }); writeFileSync(target, value, { encoding: "utf8", mode: 0o600 }); };
  try {
    const identity = { name, version: "1.0.0", description };
    write("plugin.json", JSON.stringify({ $schema: "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json", ...identity }, null, 2));
    write(".claude-plugin/plugin.json", JSON.stringify(identity, null, 2));
    write(".codex-plugin/plugin.json", JSON.stringify({ ...identity, skills: "./skills/", mcpServers: "./.mcp.json" }, null, 2));
    write("skills/workflow/SKILL.md", `---\nname: workflow\ndescription: ${JSON.stringify(description)}\n---\n\n${instructions}\n`);
    write("commands/workflow.md", `---\ndescription: ${JSON.stringify(description)}\n---\n\n${instructions}\n\nRichiesta: $ARGUMENTS\n`);
    write("agents/assistant.md", `---\nname: assistant\ndescription: ${JSON.stringify(description)}\n---\n\n${instructions}\n`);
    write("hooks/hooks.json", '{"hooks":{}}\n'); write(".mcp.json", '{"mcpServers":{}}\n');
    if (native) {
      write(".talos-plugin/plugin.json", JSON.stringify({ ...identity, entry: "./extension.mjs" }, null, 2));
      write("extension.mjs", `export default function(api) {\n  api.registerCommand({ name: ${JSON.stringify(name + ":hello")}, description: ${JSON.stringify(description)}, run: async args => ${JSON.stringify(instructions)} + "\\n\\n" + args });\n}\n`);
    }
    write("README.md", `# ${name}\n\n${description}\n\nSkill: skills/workflow/SKILL.md\nComandi: commands/*.md\nAgenti: agents/*.md\nHook: hooks/hooks.json\nMCP: .mcp.json\n\nTalos: /plugins → Importa → seleziona questa cartella.\nClaude Code: claude --plugin-dir ${JSON.stringify(destination)}\nCodex: aggiungi la cartella a un marketplace locale.\n\nLa compatibilità dei componenti specifici dell'host è indicata nell'anteprima Talos.\n`);
    return inspectPlugin(destination);
  } catch (error) { rmSync(destination, { recursive: true, force: true }); throw error; }
}

export function dependentPlugins(env: NodeJS.ProcessEnv, name: string): readonly string[] {
  return installedPlugins(env).filter(record => record.enabled && record.name !== name).flatMap(record => {
    try { return inspectPlugin(installedPluginRoot(env, record.name)).dependencies?.some(item => item.name === name && !item.optional) ? [record.name] : []; } catch { return []; }
  });
}

export function leftoverPluginData(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const folder = pluginPath(pluginsRoot(env), ".data/" + pluginName(name));
  try { return readdirSync(folder).length ? folder : undefined; } catch { return undefined; }
}
