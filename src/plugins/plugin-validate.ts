import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, join, relative, resolve, sep } from "node:path";
import { inspectPlugin, type PluginDescriptor } from "./manifest.js";
import { MOD_API_EVENTS, MOD_NATIVE_EVENTS } from "./mod-api-events.js";
import { modSourceTokens, type SourceToken } from "./mod-source-tokens.js";
import { LOCAL_MOD_EVENTS } from "./mod-ui.js";
import { MOD_CLASSIC_EVENTS } from "./mods.js";
import { pluginRegisterInput } from "./plugin-register.js";
import { typecheckModules, type TypeCompiler } from "./plugin-typecheck.js";

export interface PluginValidateFinding { readonly path: string; readonly message: string; readonly code: null }
export interface PluginValidateFile {
  readonly file: string; readonly type: "plugin" | "hooks";
  readonly errors: PluginValidateFinding[]; readonly warnings: PluginValidateFinding[]; readonly notes: string[];
  readonly gatingHooks: never[]; readonly wasm: never[]; readonly modules?: string[];
}
export interface PluginValidateReport {
  readonly success: boolean; readonly strict: boolean; readonly target: string;
  readonly manifest: PluginValidateFile | null; readonly contents: PluginValidateFile[];
  readonly provides: unknown; readonly hosts: null; readonly runs: null; readonly advice: never[]; readonly directory: null;
}

const SUFFIXES = [".ts", ".tsx", ".jsx", ".js", ".mjs", ".cjs", ".mts", ".cts"];
const KNOWN = new Set([...MOD_CLASSIC_EVENTS, ...LOCAL_MOD_EVENTS, ...MOD_API_EVENTS, ...MOD_NATIVE_EVENTS, "process.spawn", "engine.create"]);
const finding = (path: string, message: string): PluginValidateFinding => ({ path, message, code: null });
const emptyReport = (path: string, type: PluginValidateFile["type"]): PluginValidateFile => ({ file: path, type, errors: [], warnings: [], notes: [], gatingHooks: [], wasm: [] });

function calls(tokens: readonly SourceToken[], name: string): number[] {
  const found: number[] = [];
  for (let i = 0; i < tokens.length - 1; i++) {
    if (!tokens[i]!.literal && tokens[i]!.text === name && tokens[i + 1]!.text === "(" && tokens[i - 1]?.text !== ".") found.push(i);
  }
  return found;
}

function moduleFindings(root: string, entry: string, into: PluginValidateFile[], seen: Set<string>): void {
  if (seen.has(entry)) return;
  seen.add(entry);
  const name = relative(root, entry).replaceAll("\\", "/"), report = emptyReport(name, "hooks");
  into.push(report);
  if (!SUFFIXES.includes(extname(entry))) { report.errors.push(finding("root", "Suffisso non caricabile: " + extname(entry))); return; }
  if (!existsSync(entry) || !statSync(entry).isFile()) { report.errors.push(finding("root", "File mancante")); return; }
  let tokens: readonly SourceToken[];
  const source = readFileSync(entry, "utf8");
  try { tokens = modSourceTokens(source); } catch (error) { report.errors.push(finding("root", (error as Error).message)); return; }
  if (calls(tokens, "import").length) report.errors.push(finding("root", "import() dinamico: un modulo che lo contiene non si carica"));
  if (calls(tokens, "require").length) report.errors.push(finding("root", "require non esiste nell'ambiente delle mod: usa import"));
  const engine = /\bon\(\s*['"`]engine\.create['"`]/.test(source);
  const events = new Set<string>();
  for (const index of calls(tokens, "on")) {
    const event = tokens[index + 2];
    if (!event?.literal) continue;
    events.add(event.text);
    if (KNOWN.has(event.text)) continue;
    if (engine && /^[a-zA-Z]\w*\.\w+$/.test(event.text)) report.notes.push("evento di un nome aggiunto da engine.create: " + event.text);
    else report.errors.push(finding("on", "Evento sconosciuto: " + event.text));
  }
  if (events.size) report.notes.push("hook: " + [...events].sort().join(", "));
  const used = new Set([...source.matchAll(/\$\.([a-z][a-zA-Z]*\.[a-zA-Z]+)\s*\(/g)].map(match => match[1]!));
  if (used.size) report.notes.push("chiamate: " + [...used].sort().map(call => "$." + call).join(", "));
  for (let i = 1; i < tokens.length; i++) {
    const token = tokens[i]!;
    if (!token.literal || !token.text.startsWith(".") || !["from", "import"].includes(tokens[i - 1]!.text)) continue;
    const target = resolve(dirname(entry), token.text), inside = relative(root, target);
    if (inside.startsWith(".." + sep) || inside === "..") { report.errors.push(finding("import", "Import fuori dalla cartella del plugin: " + token.text)); continue; }
    const typed = !existsSync(target) && /\.[cm]?js$/.test(target) ? target.replace(/\.([cm]?)js$/, ".$1ts") : target;
    if (!existsSync(typed)) { report.errors.push(finding("import", "File importato mancante: " + token.text)); continue; }
    moduleFindings(root, typed, into, seen);
  }
}

function typeFindings(root: string, contents: readonly PluginValidateFile[], compiler: TypeCompiler | null | undefined): void {
  const modules = contents.filter(entry => entry.type === "hooks" && !entry.errors.length && /\.(?:[cm]?ts|tsx)$/.test(entry.file));
  if (!modules.length) return;
  const outcome = typecheckModules(root, modules.map(entry => join(root, entry.file)), { compiler });
  if (outcome.status !== "checked") {
    modules[0]!.warnings.push(finding("types", outcome.status === "unavailable" ? "Tipi non controllati: TypeScript (tsc) non trovato. Installalo con npm install -g typescript"
      : "Tipi non controllati: tsc non ha completato la verifica"));
    return;
  }
  for (const item of outcome.findings) {
    const report = contents.find(entry => entry.file === item.file) ?? modules[0]!;
    report.errors.push(finding("types", `${item.file}:${item.line}:${item.column} ${item.code} ${item.message}`));
  }
  if (!outcome.findings.length) modules[0]!.notes.push("tipi: nessun errore");
}

export function validatePlugin(target: string, options: { readonly strict?: boolean; readonly compiler?: TypeCompiler | null } = {}): PluginValidateReport {
  const root = resolve(target), manifestPath = join(root, ".claude-plugin/plugin.json");
  const manifest = existsSync(manifestPath) ? emptyReport(".claude-plugin/plugin.json", "plugin") : null;
  const contents: PluginValidateFile[] = [];
  let plugin: PluginDescriptor | undefined;
  try { plugin = inspectPlugin(root); }
  catch (error) { (manifest ?? contents[contents.push(emptyReport(".", "plugin")) - 1]!).errors.push(finding("root", (error as Error).message)); }
  if (!manifest && plugin && !plugin.modules?.length && !plugin.skills.length && !plugin.agents.length && !plugin.commands.length) contents.push({ ...emptyReport(".", "plugin"), errors: [finding("root", "Nessun plugin in questa cartella")] });
  if (plugin) {
    for (const warning of plugin.warnings) (manifest ?? contents[0] ?? contents[contents.push(emptyReport(".", "plugin")) - 1]!).warnings.push(finding("root", warning));
    const seen = new Set<string>();
    for (const module of plugin.modules ?? []) moduleFindings(root, module, contents, seen);
    typeFindings(root, contents, options.compiler);
    if (plugin.modules?.length) manifest?.notes.push("moduli: " + plugin.modules.map(path => relative(root, path).replaceAll("\\", "/")).join(", "));
  }
  const all = [...(manifest ? [manifest] : []), ...contents];
  const errors = all.some(entry => entry.errors.length), warnings = all.some(entry => entry.warnings.length);
  const success = !errors && !(options.strict && warnings);
  return { success, strict: options.strict === true, target: manifest ? manifestPath : root, manifest, contents: contents.filter(entry => entry.errors.length || entry.warnings.length || entry.notes.length || entry.type === "hooks"),
    provides: plugin && !errors ? (pluginRegisterInput(plugin, "user") as { provides: unknown }).provides : null, hosts: null, runs: null, advice: [], directory: null };
}

export function formatValidateReport(report: PluginValidateReport, label: { ok: string; failed: string }): string {
  const lines = [(report.success ? label.ok : label.failed) + ": " + report.target];
  for (const entry of [...(report.manifest ? [report.manifest] : []), ...report.contents]) {
    if (!entry.errors.length && !entry.warnings.length && !entry.notes.length) continue;
    lines.push("  " + entry.file);
    for (const error of entry.errors) lines.push("    x " + error.message);
    for (const warning of entry.warnings) lines.push("    ! " + warning.message);
    for (const note of entry.notes) lines.push("    - " + note);
  }
  return lines.join("\n");
}
