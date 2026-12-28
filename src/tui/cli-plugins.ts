import { dependentPlugins, leftoverPluginData } from "../plugins/store.js";
import { isRemotePlugin } from "../plugins/catalog-entries.js";
import { CliArgumentError } from "../core/cli-args.js";
import { applyNetworkSettings } from "../core/network.js";
import { sanitizeText } from "../core/text-sanitize.js";
import type { ToolContext } from "../core/types.js";
import { installPluginPlan } from "../plugins/install-plan.js";
import { inspectPlugin } from "../plugins/manifest.js";
import { marketplaceEntries, marketplaceRename, marketplaces, refreshMarketplace } from "../plugins/marketplaces.js";
import { pluginCandidates, preparePluginSource } from "../plugins/sources.js";
import { installedPluginRoot, installedPlugins, uninstallPlugin, updatePlugin, type InstalledPlugin } from "../plugins/store.js";
import { updateInstalledPlugin } from "../plugins/update.js";
import { agrees, terminalQuestions, type CliQuestions } from "./cli-questions.js";
import type { CliCommandContext } from "./cli-subcommands.js";
import { EXTRA_ACTIONS, EXTRA_WITHOUT_QUESTIONS, runPluginExtra } from "./cli-plugin-extra.js";
import { cliTable, wantsHelp } from "./cli-table.js";
import { pluginSummary } from "./plugins-menu.js";

interface Request { readonly names: readonly string[]; readonly flags: ReadonlySet<string>; readonly plugin?: string }
interface Work { readonly context: CliCommandContext; readonly questions: CliQuestions; readonly tools: ToolContext }

const SAFE_ACTIONS = ["list", "disable", ...EXTRA_WITHOUT_QUESTIONS];
const FLAGS: Readonly<Record<string, readonly string[]>> = { list: ["--json"], install: ["--disabled", "--plugin"], remove: [], enable: [], disable: [], update: [] };

function parse(action: string, argv: readonly string[]): Request {
  const names: string[] = [], flags = new Set<string>();
  let plugin: string | undefined;
  for (let i = 0; i < argv.length; i += 1) {
    const word = argv[i]!;
    if (!word.startsWith("-")) { names.push(word); continue; }
    if (!FLAGS[action]!.includes(word)) throw new CliArgumentError("opzione sconosciuta: {name}", "unknown option: {name}", { name: word });
    if (word === "--plugin") {
      plugin = argv[++i];
      if (!plugin || plugin.startsWith("-")) throw new CliArgumentError("{flag} richiede un valore", "{flag} needs a value", { flag: word });
    } else flags.add(word);
  }
  const expected = action === "list" ? 0 : 1;
  if (names.length > expected || names.length < expected && action !== "update") {
    throw new CliArgumentError("scrivi talos plugin {action} --help per vedere come si usa", "type talos plugin {action} --help to see how it is used", { action });
  }
  return { names, flags, ...(plugin ? { plugin } : {}) };
}

function installed(env: NodeJS.ProcessEnv, name: string): InstalledPlugin {
  const record = installedPlugins(env).find(item => item.name === name);
  if (!record) throw new CliArgumentError("plugin non installato: {name}. Scrivi talos plugin list per vederli", "plugin not installed: {name}. Type talos plugin list to see them", { name });
  return record;
}

function list({ flags }: Request, { env, tr, write, columns }: CliCommandContext): number {
  const rows = installedPlugins(env).map(record => {
    let version: string | null = null;
    try { version = inspectPlugin(installedPluginRoot(env, record.name)).version; } catch { }
    return { name: record.name, version, enabled: record.enabled, source: record.source };
  });
  if (flags.has("--json")) { write(JSON.stringify(rows, null, 2)); return 0; }
  if (!rows.length) { write(tr("Nessun plugin installato.", "No plugins installed.")); return 0; }
  write(cliTable(rows.map(row => [row.name, row.version ?? tr("non leggibile", "unreadable"), row.enabled ? tr("attivo", "enabled") : tr("disattivato", "disabled"), row.source]), columns).join("\n"));
  return 0;
}

function sourceOf(name: string, request: Request, env: NodeJS.ProcessEnv): { readonly source: string; readonly plugin?: string; readonly provenance?: string } {
  const fromMarket = /^([\w.-]+)@([\w.-]+)$/.exec(name);
  if (!fromMarket) return { source: name, ...(request.plugin ? { plugin: request.plugin } : {}) };
  const entries = marketplaceEntries(env, fromMarket[2]!), renamed = marketplaceRename(env, fromMarket[2]!, fromMarket[1]!);
  const entry = entries.find(item => item.label === fromMarket[1]) ?? entries.find(item => item.label === renamed);
  if (!entry) throw new CliArgumentError("{name} non è nei cataloghi salvati: aggiungi il suo catalogo da /plugins", "{name} is not in the saved catalogs: add its catalog from /plugins", { name });
  return { source: entry.path, plugin: entry.label, provenance: `${entry.label}@${fromMarket[2]!}` };
}

async function install(request: Request, { context, questions, tools }: Work): Promise<number> {
  const { env, tr, write, warn, cwd } = context, wanted = sourceOf(request.names[0]!, request, env);
  const prepared = await preparePluginSource(wanted.source, cwd, env);
  let nested: typeof prepared | undefined;
  try {
    const candidates = pluginCandidates(prepared.path), chosen = wanted.plugin ? candidates.find(item => item.label === wanted.plugin) : candidates.length === 1 ? candidates[0] : undefined;
    if (!chosen) {
      warn(candidates.length ? tr("Qui ci sono più plugin. Scegline uno con --plugin <nome>: {names}", "There are several plugins here. Choose one with --plugin <name>: {names}", { names: candidates.slice(0, 50).map(item => sanitizeText(item.label)).join(", ") })
        : tr("Qui non ci sono plugin che Talos può usare.", "There are no plugins here that Talos can use."));
      return 1;
    }
    if (isRemotePlugin(chosen.path)) nested = await preparePluginSource(chosen.path, cwd, env);
    const plugin = inspectPlugin(nested?.path ?? chosen.path);
    const enabled = !request.flags.has("--disabled") && !plugin.startsDisabled;
    write(sanitizeText(pluginSummary(plugin).join("\n")));
    if (plugin.startsDisabled) write(tr("Questo plugin nasce spento: per usarlo scrivi talos plugin enable {name}", "This plugin starts turned off: to use it type talos plugin enable {name}", { name: plugin.name }));
    const question = enabled ? tr("Installare e attivare {name}? Hook, server MCP ed estensioni eseguono codice sul tuo computer. [s/N]", "Install and enable {name}? Hooks, MCP servers and extensions run code on your computer. [y/N]", { name: plugin.name })
      : tr("Installare {name} senza attivarlo? [s/N]", "Install {name} without enabling it? [y/N]", { name: plugin.name });
    if (!await agrees(questions, question)) { warn(tr("Nessuna modifica.", "Nothing changed.")); return 1; }
    const market = marketplaces(env).find(item => item.source === wanted.source);
    await installPluginPlan(env, plugin.root, enabled, wanted.provenance ?? (market ? `${plugin.name}@${market.name}` : wanted.source), tools);
    write(enabled ? tr("{name} installato e attivo dal prossimo avvio di Talos.", "{name} installed, active the next time Talos starts.", { name: plugin.name }) : tr("{name} installato, disattivato.", "{name} installed, disabled.", { name: plugin.name }));
    return 0;
  } finally { nested?.cleanup(); prepared.cleanup(); }
}

async function enable(name: string, { context, questions, tools }: Work): Promise<number> {
  const { env, tr, write, warn } = context, record = installed(env, name), root = installedPluginRoot(env, name);
  if (record.enabled) { write(tr("{name} è già attivo.", "{name} is already enabled.", { name })); return 0; }
  write(sanitizeText(pluginSummary(inspectPlugin(root)).join("\n")));
  if (!await agrees(questions, tr("Attivare {name}? Hook, server MCP ed estensioni eseguono codice sul tuo computer. [s/N]", "Enable {name}? Hooks, MCP servers and extensions run code on your computer. [y/N]", { name }))) { warn(tr("Nessuna modifica.", "Nothing changed.")); return 1; }
  await installPluginPlan(env, root, true, record.source, tools, true);
  write(tr("{name} attivo dal prossimo avvio di Talos.", "{name} active the next time Talos starts.", { name }));
  return 0;
}

function warnDependents(name: string, { env, tr, warn }: CliCommandContext): void {
  const names = dependentPlugins(env, name);
  if (names.length) warn(tr("Senza {name} si fermano anche: {names}", "Without {name} these stop too: {names}", { name, names: names.join(", ") }));
}

function disable(name: string, context: CliCommandContext): number {
  const { env, tr, write } = context;
  installed(env, name);
  warnDependents(name, context);
  updatePlugin(env, name, { enabled: false });
  write(tr("{name} disattivato dal prossimo avvio di Talos.", "{name} disabled the next time Talos starts.", { name }));
  return 0;
}

async function remove(name: string, { context, questions }: Work): Promise<number> {
  const { env, tr, write, warn } = context;
  installed(env, name);
  warnDependents(name, context);
  if (!await agrees(questions, tr("Rimuovere {name} con le sue impostazioni? [s/N]", "Remove {name} with its settings? [y/N]", { name }))) { warn(tr("Nessuna modifica.", "Nothing changed.")); return 1; }
  uninstallPlugin(env, name);
  const data = leftoverPluginData(env, name);
  if (data) write(tr("I dati salvati dal plugin restano in {path}: cancellali se non servono.", "The data saved by the plugin stays in {path}: delete it if you do not need it.", { path: data }));
  write(tr("{name} rimosso.", "{name} removed.", { name }));
  return 0;
}

async function update(names: readonly string[], { context, tools }: Work): Promise<number> {
  const { env, tr, write, warn, cwd } = context, records = names.length ? names.map(name => installed(env, name)) : installedPlugins(env);
  if (!records.length) { write(tr("Nessun plugin installato.", "No plugins installed.")); return 0; }
  const refreshed = new Map<string, Promise<unknown>>();
  let failed = false;
  for (const record of records) {
    try {
      const market = marketplaces(env).find(item => record.source.endsWith("@" + item.name));
      if (market && !refreshed.has(market.name)) refreshed.set(market.name, refreshMarketplace(env, market.source, tools.signal, market.name, cwd));
      if (market) await refreshed.get(market.name);
      const result = await updateInstalledPlugin(env, record.name, tools);
      write(result.changed ? `${record.name} ${sanitizeText(result.previousVersion)} → ${sanitizeText(result.version)}` : tr("{name} è già aggiornato.", "{name} is already up to date.", { name: record.name }));
    } catch (error) { failed = true; warn(`${record.name}: ${sanitizeText((error as Error).message)}`); }
  }
  return failed ? 1 : 0;
}

export async function runPluginCommand(argv: readonly string[], context: CliCommandContext, questions: CliQuestions = terminalQuestions(context.env)): Promise<number> {
  const [action = "", ...rest] = argv, { env, tr, write, warn } = context;
  if (wantsHelp(argv)) {
    write(tr("Uso: talos plugin list [--json]\n     talos plugin install <cartella|repository|nome@catalogo> [--plugin <nome>] [--disabled]\n     talos plugin update [nome]\n     talos plugin enable|disable|remove <nome>\n     talos plugin details <nome> [--json]\n     talos plugin configure <nome> [opzione=valore | opzione]\n     talos plugin init <cartella> [--name <nome>] [--description <testo>] [--with-code]\n     talos plugin tag [cartella]\n     talos plugin catalog list [--json] | add <cartella|repository> | update [nome] | remove <nome>\nPrima di installare, attivare, aggiornare o rimuovere, Talos mostra cosa cambia e chiede conferma.", "Usage: talos plugin list [--json]\n       talos plugin install <folder|repository|name@catalog> [--plugin <name>] [--disabled]\n       talos plugin update [name]\n       talos plugin enable|disable|remove <name>\n       talos plugin details <name> [--json]\n       talos plugin configure <name> [option=value | option]\n       talos plugin init <folder> [--name <name>] [--description <text>] [--with-code]\n       talos plugin tag [folder]\n       talos plugin catalog list [--json] | add <folder|repository> | update [name] | remove <name>\nBefore installing, enabling, updating or removing, Talos shows what changes and asks for confirmation."));
    return 0;
  }
  const extra = EXTRA_ACTIONS.includes(action);
  if (!extra && !Object.hasOwn(FLAGS, action)) throw new CliArgumentError("comando sconosciuto. Scrivi talos {command} --help", "unknown command. Type talos {command} --help", { command: "plugin list" });
  const request = extra ? { names: [], flags: new Set<string>() } : parse(action, rest), readsOnly = ["catalog", "marketplace"].includes(action) && [undefined, "list", "--json"].includes(rest[0]) || action === "configure" && rest.length === 1;
  if (env["TALOS_NO_GLOBAL_CONFIG"] === "1") { warn(tr("I plugin sono spenti: la variabile TALOS_NO_GLOBAL_CONFIG esclude le tue impostazioni.", "Plugins are off: the TALOS_NO_GLOBAL_CONFIG variable leaves out your settings.")); return 1; }
  if (!SAFE_ACTIONS.includes(action) && !readsOnly && !questions.interactive) { warn(tr("Serve la tua conferma: apri un terminale e ripeti il comando.", "Your confirmation is needed: open a terminal and repeat the command.")); return 1; }
  const tools: ToolContext = { cwd: context.cwd, env, signal: new AbortController().signal,
    confirm: async (_action, detail) => { write(sanitizeText(detail)); return agrees(questions, tr("Continuare? [s/N]", "Continue? [y/N]")); } };
  const work: Work = { context, questions, tools };
  try {
    if (action === "list") return list(request, context);
    if (action === "disable") return disable(request.names[0]!, context);
    applyNetworkSettings(env);
    if (extra) return await runPluginExtra(action, rest, { context, questions, record: name => installed(env, name), signal: tools.signal });
    if (action === "install") return await install(request, work);
    if (action === "enable") return await enable(request.names[0]!, work);
    if (action === "remove") return await remove(request.names[0]!, work);
    return await update(request.names, work);
  } catch (error) {
    if (error instanceof CliArgumentError) throw error;
    warn(tr("Plugin: operazione non riuscita: {reason}", "Plugin operation failed: {reason}", { reason: sanitizeText((error as Error).message) }));
    return 1;
  }
}
