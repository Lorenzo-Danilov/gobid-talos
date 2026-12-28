import { execFileSync } from "node:child_process";
import { basename, resolve } from "node:path";
import { CliArgumentError } from "../core/cli-args.js";
import { internalEnvironment } from "../core/internal-env.js";
import { sanitizeText } from "../core/text-sanitize.js";
import { recordOrEmpty } from "../core/values.js";
import { inspectPlugin } from "../plugins/manifest.js";
import { configureMarketplace, marketplaceEntries, marketplaceProblems, marketplaces, refreshMarketplace } from "../plugins/marketplaces.js";
import { pluginWeight } from "../plugins/plugin-tokens.js";
import { validatePlugin } from "../plugins/plugin-validate.js";
import { installedPluginRoot, installedPlugins, scaffoldPlugin, updatePlugin, type InstalledPlugin } from "../plugins/store.js";
import { agrees, type CliQuestions } from "./cli-questions.js";
import type { CliCommandContext } from "./cli-subcommands.js";
import { cliTable } from "./cli-table.js";
import { pluginSummary } from "./plugins-menu.js";

export const EXTRA_ACTIONS: readonly string[] = ["details", "init", "configure", "tag", "catalog", "marketplace"];
export const EXTRA_WITHOUT_QUESTIONS: readonly string[] = ["details", "init", "tag"];
interface Work { readonly context: CliCommandContext; readonly questions: CliQuestions; readonly record: (name: string) => InstalledPlugin; readonly signal: AbortSignal }
type Values = Readonly<Record<string, string>>;

function misuse(action: string): CliArgumentError {
  return new CliArgumentError("scrivi talos plugin {action} --help per vedere come si usa", "type talos plugin {action} --help to see how it is used", { action });
}

function split(action: string, argv: readonly string[], known: Readonly<Record<string, boolean>>): { readonly names: readonly string[]; readonly flags: Values } {
  const names: string[] = [], flags: Record<string, string> = {};
  for (let at = 0; at < argv.length; at += 1) {
    const word = argv[at]!;
    if (!word.startsWith("-")) { names.push(word); continue; }
    if (!Object.hasOwn(known, word)) throw new CliArgumentError("opzione sconosciuta: {name}", "unknown option: {name}", { name: word });
    if (!known[word]) { flags[word] = "true"; continue; }
    const value = argv[++at];
    if (!value || value.startsWith("-")) throw new CliArgumentError("{flag} richiede un valore", "{flag} needs a value", { flag: word });
    flags[word] = value;
  }
  return { names, flags };
}

function details(argv: readonly string[], { context: { env, write }, record }: Work): number {
  const { names, flags } = split("details", argv, { "--json": false });
  if (names.length !== 1) throw misuse("details");
  const row = record(names[0]!), plugin = inspectPlugin(installedPluginRoot(env, row.name));
  if (!flags["--json"]) { write(sanitizeText(pluginSummary(plugin).join("\n"))); return 0; }
  write(JSON.stringify({ name: plugin.name, displayName: plugin.displayName ?? plugin.name, version: plugin.version, description: plugin.description, enabled: row.enabled, source: row.source, tokens: pluginWeight(plugin),
    skills: plugin.skills.length, commands: plugin.commands.map(command => command.name), agents: plugin.agents.length, hooks: plugin.hooks.map(hook => hook.event), mcpServers: Object.keys(plugin.mcp), lspServers: Object.keys(plugin.lsp ?? {}),
    dependencies: plugin.dependencies ?? [], options: Object.keys(plugin.userConfig), warnings: plugin.warnings }, null, 2));
  return 0;
}

function init(argv: readonly string[], { context: { cwd, tr, write } }: Work): number {
  const { names, flags } = split("init", argv, { "--name": true, "--description": true, "--with-code": false });
  if (names.length !== 1) throw misuse("init");
  const folder = resolve(cwd, names[0]!), name = flags["--name"] ?? basename(folder);
  const plugin = scaffoldPlugin(folder, name, flags["--description"] ?? tr("Descrivi qui a cosa serve il plugin", "Describe here what the plugin is for"), tr("Scrivi qui le istruzioni per Talos.", "Write the instructions for Talos here."), flags["--with-code"] !== undefined);
  write(tr("{name} creato in {path}. Provalo con talos --plugin-dir {path}", "{name} created in {path}. Try it with talos --plugin-dir {path}", { name: plugin.name, path: folder }));
  return 0;
}

async function configure(argv: readonly string[], { context: { env, columns, tr, write, warn }, questions, record }: Work): Promise<number> {
  const { names: [name, ...changes] } = split("configure", argv, {});
  if (!name) throw misuse("configure");
  const row = record(name), fields = inspectPlugin(installedPluginRoot(env, name)).userConfig, secret = (key: string): boolean => recordOrEmpty(fields[key])["sensitive"] === true;
  if (!changes.length) {
    const keys = Object.keys(fields);
    if (!keys.length) { write(tr("{name} non ha opzioni da configurare.", "{name} has no options to set.", { name })); return 0; }
    write(sanitizeText(cliTable(keys.map(key => [key, row.options[key] === undefined ? tr("non impostata", "not set") : secret(key) ? tr("impostata, nascosta", "set, hidden") : row.options[key]!, String(recordOrEmpty(fields[key])["description"] ?? "")]), columns).join("\n")));
    return 0;
  }
  const options: Record<string, string> = { ...row.options };
  for (const change of changes) {
    const at = change.indexOf("="), key = at < 0 ? change : change.slice(0, at);
    if (!Object.hasOwn(fields, key)) throw new CliArgumentError("{name} non ha questa opzione: {key}", "{name} does not have this option: {key}", { name, key });
    if (at >= 0 && secret(key)) throw new CliArgumentError("{key} è un valore segreto: scrivi solo il suo nome e Talos lo chiede senza mostrarlo", "{key} is a secret value: type only its name and Talos asks for it without showing it", { key });
    const value = at >= 0 ? change.slice(at + 1) : await questions.ask(`${key}: `, secret(key));
    if (value === null) { warn(tr("Nessuna modifica.", "Nothing changed.")); return 1; }
    options[key] = value;
  }
  updatePlugin(env, name, { options });
  write(tr("Opzioni di {name} salvate: valgono dal prossimo avvio di Talos.", "Options of {name} saved: they apply the next time Talos starts.", { name }));
  return 0;
}

function tag(argv: readonly string[], { context: { env, cwd, tr, write, warn } }: Work): number {
  const { names } = split("tag", argv, {});
  if (names.length > 1) throw misuse("tag");
  const folder = resolve(cwd, names[0] ?? "."), plugin = inspectPlugin(folder), name = `${plugin.name}--v${plugin.version}`;
  const git = (...args: string[]): string => execFileSync("git", args, { cwd: folder, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], windowsHide: true, env: internalEnvironment(env) }).trim();
  if (!/^\d+\.\d+\.\d+$/.test(plugin.version)) { warn(tr("La versione deve essere come 1.2.3: ora è {version}.", "The version must look like 1.2.3: it is now {version}.", { version: sanitizeText(plugin.version) })); return 1; }
  if (!validatePlugin(folder, { compiler: null }).success) { warn(tr("Il plugin ha errori: guardali con talos plugin validate.", "The plugin has errors: see them with talos plugin validate.")); return 1; }
  if (git("status", "--porcelain", "--", ".")) { warn(tr("Ci sono modifiche non salvate in git: fai prima un commit.", "There are changes not saved in git: commit them first.")); return 1; }
  if (git("tag", "--list", name)) { warn(tr("{tag} esiste già: aumenta la versione nel manifest.", "{tag} already exists: raise the version in the manifest.", { tag: name })); return 1; }
  git("tag", name);
  write(tr("Creato {tag}. Per pubblicarlo: git push origin {tag}", "Created {tag}. To publish it: git push origin {tag}", { tag: name }));
  return 0;
}

async function catalog(argv: readonly string[], { context: { env, cwd, columns, tr, write, warn }, questions, signal }: Work): Promise<number> {
  const [action = "list", ...rest] = argv[0]?.startsWith("-") ? ["list", ...argv] : argv, { names, flags } = split("catalog", rest, action === "list" ? { "--json": false } : {}), known = marketplaces(env);
  const one = (): (typeof known)[number] => {
    const found = known.find(item => item.name === names[0]);
    if (!found) throw new CliArgumentError("catalogo non salvato: {name}. Scrivi talos plugin catalog list per vederli", "catalog not saved: {name}. Type talos plugin catalog list to see them", { name: names[0] ?? "" });
    return found;
  };
  if (names.length > (action === "list" ? 0 : 1) || ["add", "remove"].includes(action) && !names.length) throw misuse("catalog");
  if (action === "list") {
    const rows = known.map(item => ({ name: item.name, source: item.source, plugins: marketplaceEntries(env, item.name).map(entry => entry.label), problems: marketplaceProblems(env, item.name).map(({ plugin, problem }) => ({ plugin, problem })) }));
    if (flags["--json"]) { write(JSON.stringify(rows, null, 2)); return 0; }
    if (!rows.length) { write(tr("Nessun catalogo salvato.", "No saved catalogs.")); return 0; }
    write(sanitizeText(cliTable(rows.map(row => [row.name, tr("{count} plugin", "{count} plugins", { count: row.plugins.length }), row.source]), columns).join("\n")));
    for (const row of rows) for (const { plugin, problem } of row.problems) warn(sanitizeText(`${row.name} · ${plugin}: ${problem}`));
    return 0;
  }
  if (action === "add") {
    if (!await agrees(questions, tr("Salvare il catalogo {source}? I suoi plugin si installano solo quando lo chiedi. [s/N]", "Save the catalog {source}? Its plugins are installed only when you ask. [y/N]", { source: sanitizeText(names[0]!) }))) { warn(tr("Nessuna modifica.", "Nothing changed.")); return 1; }
    const source = /^\.{1,2}(?:[/\\]|$)/.test(names[0]!) ? resolve(cwd, names[0]!) : names[0]!, saved = await refreshMarketplace(env, source, signal, undefined, cwd);
    write(tr("Catalogo {name} salvato: installa con talos plugin install <nome>@{name}", "Catalog {name} saved: install with talos plugin install <name>@{name}", { name: saved.name }));
    return 0;
  }
  if (action === "remove") {
    const item = one();
    if (!await agrees(questions, tr("Togliere il catalogo {name}? I plugin installati restano, ma non si aggiornano più. [s/N]", "Remove the catalog {name}? Installed plugins stay, but no longer update. [y/N]", { name: item.name }))) { warn(tr("Nessuna modifica.", "Nothing changed.")); return 1; }
    configureMarketplace(env, item.name, null);
    write(tr("{name} rimosso.", "{name} removed.", { name: item.name }));
    return 0;
  }
  if (action !== "update") throw misuse("catalog");
  let failed = false;
  for (const item of names.length ? [one()] : known) {
    try { await refreshMarketplace(env, item.source, signal, item.name, cwd); write(tr("Catalogo {name} aggiornato.", "Catalog {name} updated.", { name: item.name })); }
    catch (error) { failed = true; warn(sanitizeText(`${item.name}: ${(error as Error).message}`)); }
  }
  return failed ? 1 : 0;
}

export async function runPluginExtra(action: string, argv: readonly string[], work: Work): Promise<number> {
  if (action === "details") return details(argv, work);
  if (action === "init") return init(argv, work);
  if (action === "configure") return configure(argv, work);
  return action === "tag" ? tag(argv, work) : catalog(argv, work);
}
