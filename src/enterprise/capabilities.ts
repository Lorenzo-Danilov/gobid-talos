import { isRemotePlugin } from "../plugins/catalog-entries.js";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { talosConfigDir } from "../core/env-paths.js";
import { containsSecret } from "../core/secrets.js";
import type { ToolContext } from "../core/types.js";
import { hookId, normalizeHook, type CommandHook } from "../hooks/definition.js";
import { managedHooks, readHooks, removeHook, saveHook } from "../hooks/store.js";
import { configuredMcpServers, normalizeMcpConfig, setMcpServer } from "../mcp/config.js";
import { installPluginPlan } from "../plugins/install-plan.js";
import { configureMarketplace, marketplaceEntries, marketplaces, refreshMarketplace } from "../plugins/marketplaces.js";
import { inspectPlugin } from "../plugins/manifest.js";
import { pluginPath } from "../plugins/paths.js";
import { pluginCandidates, preparePluginSource } from "../plugins/sources.js";
import { installedPluginRoot, installedPlugins, uninstallPlugin, updatePlugin } from "../plugins/store.js";
import { updateInstalledPlugin } from "../plugins/update.js";
import { createSkill, skillRoot } from "../skills/skill-create.js";
import { discoverSkills, skillsInRoot, type Skill } from "../skills/skills.js";
import { EnterpriseError } from "./errors.js";
import { withHiddenValues, withRestoredValues } from "./hidden-values.js";
import { fieldsOf, optionalFlag, optionalText, requiredFlag, requiredText, textList, type OperationInput, type Operations } from "./operation.js";
import { placeOf, type Place } from "./projects.js";
import { personalToolRule, readPersonalRules } from "./rules.js";

const PROJECT = "progetto, facoltativo: senza vale per l'utente", PLAIN_HEADER = ["name", "description", "allowed-tools", "allowedTools"];
const FILES = {
  agents: { ending: /\.md$/, root: (env: NodeJS.ProcessEnv) => join(talosConfigDir(env), "agents") },
  prompts: { ending: /\.md$/, root: (_env: NodeJS.ProcessEnv, home: string) => join(home, ".talos", "prompts") },
  extensions: { ending: /\.(?:ts|js|mjs)$/, root: (env: NodeJS.ProcessEnv) => join(talosConfigDir(env), "extensions") },
  workflows: { ending: /\.m?js$/, root: (env: NodeJS.ProcessEnv) => join(talosConfigDir(env), "workflows") },
  themes: { ending: /\.json$/, root: (_env: NodeJS.ProcessEnv, home: string) => join(home, ".talos", "themes") },
} as const;
const FILE_KINDS = Object.keys(FILES).join(", "), MAX_FILE_CHARS = 200_000, PLUGIN_MS = 600_000;

async function withPluginChange<T>(input: OperationInput, env: NodeJS.ProcessEnv, change: (context: ToolContext) => Promise<T>): Promise<T> {
  const agreed = optionalFlag(input, "confirm"), refused: string[] = [];
  const confirm = async (_action: string, detail: string): Promise<boolean> => { if (!agreed) refused.push(detail); return agreed; };
  try { return await change({ cwd: placeOf({}, env).folder, env, signal: AbortSignal.timeout(PLUGIN_MS), confirm } as unknown as ToolContext); }
  catch (error) {
    if (refused[0]) throw new EnterpriseError(`${refused[0]}\nPer procedere ripeti con confirm: true`, "conflict");
    throw error;
  }
}

function installedPlugin(input: OperationInput, env: NodeJS.ProcessEnv) {
  const name = requiredText(input, "name"), found = installedPlugins(env).find(plugin => plugin.name === name);
  if (!found) throw new EnterpriseError(`plugin non installato: ${name}`, "not_found");
  return found;
}

async function installPlugin(input: OperationInput, env: NodeJS.ProcessEnv): Promise<unknown> {
  const source = requiredText(input, "source"), wanted = optionalText(input, "plugin"), { folder } = placeOf({}, env), prepared = await preparePluginSource(source, folder, env);
  let nested: typeof prepared | undefined;
  try {
    const candidates = pluginCandidates(prepared.path), chosen = wanted ? candidates.find(item => item.label === wanted) : candidates.length === 1 ? candidates[0] : undefined;
    if (!chosen) throw new EnterpriseError(`scegli il plugin con plugin: ${candidates.slice(0, 50).map(item => item.label).join(", ") || "nessuno trovato"}`, "not_found");
    if (isRemotePlugin(chosen.path)) nested = await preparePluginSource(chosen.path, folder, env);
    const directory = nested?.path ?? chosen.path, market = marketplaces(env).find(item => item.source === source), from = market ? `${inspectPlugin(directory).name}@${market.name}` : source;
    const plugin = await withPluginChange(input, env, context => installPluginPlan(env, directory, !optionalFlag(input, "disabled"), from, context));
    return { name: plugin.name, version: plugin.version };
  } finally { nested?.cleanup(); prepared.cleanup(); }
}

const skillsOf = (place: Place, env: NodeJS.ProcessEnv): readonly Skill[] => discoverSkills(place.folder, { env, projectTrusted: place.scope === "project" && place.trusted });
const ownSkillRoot = (place: Place): string => skillRoot(place.scope, place.folder, place.folder);

function ownSkill(place: Place, name: string): Skill | undefined {
  return skillsInRoot(ownSkillRoot(place)).find(skill => skill.name === name && dirname(dirname(skill.path)) === ownSkillRoot(place));
}

function skillFiles(folder: string, inside = ""): readonly string[] {
  return readdirSync(join(folder, inside), { withFileTypes: true }).flatMap(entry => {
    const path = inside ? `${inside}/${entry.name}` : entry.name;
    return entry.isDirectory() ? skillFiles(folder, path) : entry.isFile() ? [path] : [];
  }).slice(0, 500);
}

function saveSkill(input: OperationInput, env: NodeJS.ProcessEnv): unknown {
  const place = placeOf(input, env), name = requiredText(input, "name"), overwrite = optionalFlag(input, "overwrite"), existing = ownSkill(place, name);
  const special = Object.keys(existing?.frontmatter ?? {}).filter(field => !PLAIN_HEADER.includes(field));
  if (special.length && !optionalFlag(input, "replaceHeader")) throw new EnterpriseError(`la skill ha impostazioni che andrebbero perse (${special.join(", ")}): conferma con replaceHeader`, "conflict");
  pluginPath(place.folder, ".talos/skills");
  const files = Object.entries(fieldsOf(input, "files")).map(([path, content]) => {
    if (typeof content !== "string") throw new EnterpriseError(`il contenuto di ${path} deve essere testo`);
    return { path, content };
  });
  if (existing) for (const { path } of files) pluginPath(dirname(existing.path), path);
  const saved = createSkill(ownSkillRoot(place), { name, description: requiredText(input, "description"), body: requiredText(input, "body"), files, allowedTools: textList(input, "allowedTools"), overwrite });
  return { name, path: saved.skillFile, replaced: saved.replaced };
}

function filePlace(input: OperationInput, env: NodeJS.ProcessEnv): { readonly root: string; readonly ending: RegExp } {
  const kind = requiredText(input, "kind"), place = placeOf(input, env);
  if (!Object.hasOwn(FILES, kind)) throw new EnterpriseError(`kind deve essere ${FILE_KINDS}`);
  const { ending, root } = FILES[kind as keyof typeof FILES];
  if (place.scope === "user") return { root: root(env, place.folder), ending };
  pluginPath(place.folder, `.talos/${kind}`);
  return { root: join(place.folder, ".talos", kind), ending };
}

function fileOf(input: OperationInput, env: NodeJS.ProcessEnv, mustExist: boolean): string {
  const { root, ending } = filePlace(input, env), name = requiredText(input, "name"), path = join(root, name);
  if (!/^[\w][\w .-]{0,120}$/.test(name) || !ending.test(name)) throw new EnterpriseError(`nome del file non valido: ${name}`);
  const found = existsSync(path);
  if (found && !lstatSync(path).isFile()) throw new EnterpriseError("non e' un file normale", "forbidden");
  if (!found && mustExist) throw new EnterpriseError(`file sconosciuto: ${name}`, "not_found");
  return path;
}

function saveFile(input: OperationInput, env: NodeJS.ProcessEnv): unknown {
  const path = fileOf(input, env, false), content = requiredText(input, "content"), replaced = existsSync(path);
  if (content.length > MAX_FILE_CHARS) throw new EnterpriseError("file troppo grande");
  if (containsSecret(content)) throw new EnterpriseError("il contenuto sembra includere un segreto: usa una variabile d'ambiente");
  if (replaced && !optionalFlag(input, "overwrite")) throw new EnterpriseError("il file esiste gia': conferma con overwrite", "conflict");
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = mkdtempSync(join(dirname(path), ".scrittura-"));
  try { writeFileSync(join(temporary, "file"), content, { mode: 0o600 }); renameSync(join(temporary, "file"), path); }
  finally { rmSync(temporary, { recursive: true, force: true }); }
  return { path, replaced };
}

function hookPlace(input: OperationInput, env: NodeJS.ProcessEnv): readonly [string, "user" | "project"] {
  const { folder, scope } = placeOf(input, env);
  return [folder, scope];
}

function changeServer(input: OperationInput, env: NodeJS.ProcessEnv, change: (current: unknown) => unknown): unknown {
  const name = requiredText(input, "name"), saved = configuredMcpServers(env), current = Object.hasOwn(saved, name) ? saved[name] : undefined;
  setMcpServer(env, name, normalizeMcpConfig(change(current)));
  return { name };
}

export const capabilityOperations: Operations = {
  "tools.list": { write: false, about: "Strumenti di Talos con la regola personale; quelli dei server MCP hanno nome mcp__server__strumento", fields: {}, run: async (_input, env) => {
    const { createToolRegistry } = await import("../core/bootstrap.js"), registry = createToolRegistry(env), { revision, permissions } = readPersonalRules(env);
    return { revision, tools: registry.names().map(name => ({ name, description: registry.get(name)?.description ?? "", rule: personalToolRule(permissions, name) })) };
  } },
  "hooks.list": { write: false, about: "Hook aziendali e propri; i valori delle variabili sono nascosti", fields: { project: PROJECT }, run: (input, env) => {
    const [folder, scope] = hookPlace(input, env), shown = (hooks: readonly CommandHook[]) => hooks.map(hook => withHiddenValues(hook));
    return { company: shown(managedHooks(env)), hooks: shown(readHooks(env, folder, scope)) };
  } },
  "hooks.save": { write: true, about: "Crea o sostituisce un hook; quelli aziendali si cambiano con company.set", fields: { id: "nome", hook: "definizione", project: PROJECT }, run: (input, env) => {
    const [folder, scope] = hookPlace(input, env), id = hookId(input["id"]), existing = readHooks(env, folder, scope).find(hook => hook.id === id);
    saveHook(env, folder, scope, normalizeHook(withRestoredValues(fieldsOf(input, "hook"), existing), id), existing !== undefined);
    return { id };
  } },
  "hooks.remove": { write: true, about: "Toglie un hook", fields: { id: "nome", project: PROJECT }, run: (input, env) => {
    const [folder, scope] = hookPlace(input, env), id = hookId(input["id"]);
    if (!readHooks(env, folder, scope).some(hook => hook.id === id)) throw new EnterpriseError(`hook sconosciuto: ${id}`, "not_found");
    removeHook(env, folder, scope, id);
    return { id };
  } },
  "mcp.list": { write: false, about: "Server MCP; chiavi e intestazioni sono nascoste", fields: {}, run: (_input, env) => ({ servers: withHiddenValues(configuredMcpServers(env)) }) },
  "mcp.save": { write: true, about: "Crea o sostituisce un server MCP; un valore nascosto rimandato uguale resta com'era", fields: { name: "nome", server: "command e args, oppure url" }, run: (input, env) =>
    changeServer(input, env, current => withRestoredValues(fieldsOf(input, "server"), current)) },
  "mcp.enable": { write: true, about: "Accende o spegne un server MCP", fields: { name: "nome", enabled: "true o false" }, run: (input, env) => changeServer(input, env, current => {
    if (!current) throw new EnterpriseError("server MCP sconosciuto", "not_found");
    return { ...current, enabled: requiredFlag(input, "enabled") };
  }) },
  "mcp.remove": { write: true, about: "Toglie un server MCP", fields: { name: "nome" }, run: (input, env) => {
    const name = requiredText(input, "name");
    if (!Object.hasOwn(configuredMcpServers(env), name)) throw new EnterpriseError(`server MCP sconosciuto: ${name}`, "not_found");
    setMcpServer(env, name, null);
    return { name };
  } },
  "skills.list": { write: false, about: "Skill disponibili", fields: { project: PROJECT }, run: (input, env) => ({ skills: skillsOf(placeOf(input, env), env).map(({ name, description, source, path }) => ({ name, description, source, path })) }) },
  "skills.read": { write: false, about: "Testo e file di una skill", fields: { name: "nome", project: PROJECT }, run: (input, env) => {
    const place = placeOf(input, env), name = requiredText(input, "name"), skill = ownSkill(place, name) ?? skillsOf(place, env).find(item => item.name === name);
    if (!skill) throw new EnterpriseError(`skill sconosciuta: ${name}`, "not_found");
    const packaged = skill.path.endsWith("SKILL.md") && existsSync(skill.path);
    return { name, description: skill.description, body: skill.body, header: skill.frontmatter ?? {}, path: skill.path, files: packaged ? skillFiles(dirname(skill.path)) : [] };
  } },
  "skills.save": { write: true, about: "Crea o sostituisce una skill", fields: { name: "nome", description: "quando usarla", body: "istruzioni", files: "percorso: testo", allowedTools: "strumenti", overwrite: "true per sostituire", replaceHeader: "true per perdere le altre impostazioni", project: PROJECT }, run: saveSkill },
  "skills.remove": { write: true, about: "Elimina una skill dell'utente o del progetto", fields: { name: "nome", project: PROJECT }, run: (input, env) => {
    const place = placeOf(input, env), name = requiredText(input, "name"), skill = ownSkill(place, name);
    if (!skill) throw new EnterpriseError(`skill sconosciuta, o non gestita da qui: ${name}`, "not_found");
    rmSync(dirname(skill.path), { recursive: true });
    return { name };
  } },
  "plugins.list": { write: false, about: "Plugin installati", fields: {}, run: (_input, env) => ({ plugins: installedPlugins(env).map(({ name, enabled, source }) => {
    let version: string | undefined;
    try { version = inspectPlugin(installedPluginRoot(env, name)).version; } catch { version = undefined; }
    return { name, enabled, source, ...(version ? { version } : {}) };
  }) }) },
  "plugins.install": { write: true, about: "Installa un plugin da una cartella o da un repository", fields: { source: "cartella o indirizzo", plugin: "nome, se ce n'e' piu' di uno", disabled: "true per non attivarlo", confirm: "true per accettare le dipendenze" }, run: installPlugin },
  "plugins.enable": { write: true, about: "Attiva o disattiva un plugin", fields: { name: "nome", enabled: "true o false", confirm: "true per accettare le dipendenze" }, run: async (input, env) => {
    const plugin = installedPlugin(input, env), enabled = requiredFlag(input, "enabled");
    if (enabled && !plugin.enabled) await withPluginChange(input, env, context => installPluginPlan(env, installedPluginRoot(env, plugin.name), true, plugin.source, context, true));
    else if (!enabled) updatePlugin(env, plugin.name, { enabled });
    return { name: plugin.name, enabled };
  } },
  "plugins.update": { write: true, about: "Aggiorna un plugin; senza confirm dice soltanto cosa cambierebbe", fields: { name: "nome", confirm: "true per aggiornare" }, run: (input, env) => {
    const { name } = installedPlugin(input, env);
    return withPluginChange(input, env, context => updateInstalledPlugin(env, name, context));
  } },
  "catalogs.list": { write: false, about: "Cataloghi di plugin salvati e plugin che offrono", fields: {}, run: (_input, env) => ({ catalogs: marketplaces(env).map(({ name, source, updatedAt, autoUpdate }) => ({ name, source, updatedAt, autoUpdate })), plugins: marketplaceEntries(env).map(({ label, path, marketplace }) => ({ name: label, source: path, catalog: marketplace })) }) },
  "catalogs.save": { write: true, about: "Aggiunge un catalogo di plugin, o lo aggiorna", fields: { source: "cartella o indirizzo", autoUpdate: "true per aggiornarlo da solo" }, run: async (input, env) => {
    const { name } = await refreshMarketplace(env, requiredText(input, "source"), AbortSignal.timeout(PLUGIN_MS), undefined, placeOf({}, env).folder);
    if (input["autoUpdate"] !== undefined) configureMarketplace(env, name, requiredFlag(input, "autoUpdate"));
    return { name };
  } },
  "catalogs.remove": { write: true, about: "Toglie un catalogo di plugin", fields: { name: "nome" }, run: (input, env) => {
    const name = requiredText(input, "name");
    if (!marketplaces(env).some(item => item.name === name)) throw new EnterpriseError(`catalogo sconosciuto: ${name}`, "not_found");
    configureMarketplace(env, name, null);
    return { name };
  } },
  "plugins.remove": { write: true, about: "Rimuove un plugin con le sue impostazioni", fields: { name: "nome" }, run: (input, env) => {
    const { name } = installedPlugin(input, env);
    uninstallPlugin(env, name);
    return { name };
  } },
  "files.list": { write: false, about: `File di ${FILE_KINDS}`, fields: { kind: FILE_KINDS, project: PROJECT }, run: (input, env) => {
    const { root, ending } = filePlace(input, env);
    return { folder: root, files: existsSync(root) ? readdirSync(root, { withFileTypes: true }).filter(entry => entry.isFile() && ending.test(entry.name)).map(entry => entry.name).sort() : [] };
  } },
  "files.read": { write: false, about: "Testo di un agente, comando, estensione, workflow o tema", fields: { kind: FILE_KINDS, name: "nome del file", project: PROJECT }, run: (input, env) => ({ content: readFileSync(fileOf(input, env, true), "utf8") }) },
  "files.save": { write: true, about: "Crea o sostituisce un agente, comando, estensione, workflow o tema", fields: { kind: FILE_KINDS, name: "nome del file", content: "testo", overwrite: "true per sostituire", project: PROJECT }, run: saveFile },
  "files.remove": { write: true, about: "Elimina un agente, comando, estensione, workflow o tema", fields: { kind: FILE_KINDS, name: "nome del file", project: PROJECT }, run: (input, env) => {
    rmSync(fileOf(input, env, true));
    return { name: input["name"] };
  } },
};
