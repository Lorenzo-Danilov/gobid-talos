import { resolve, join } from "node:path";
import { homeDirFromEnv } from "../core/env-paths.js";
import { importMcpCandidates, mcpImportSources, saveMcpCandidates } from "../mcp/config.js";
import type { McpRuntime } from "../mcp/runtime.js";
import type { InputControl } from "./repl.js";
import type { TuiTheme } from "./branding.js";
import { selectOption } from "./selector.js";
import { tr } from "./i18n.js";

export async function showMcpImportMenu(opts: { ctl: InputControl; theme: TuiTheme; terminalColumns: () => number;
  env: NodeJS.ProcessEnv; cwd: string; signal: AbortSignal; runtime?: McpRuntime }): Promise<void> {
  const common = { ctl: opts.ctl, theme: opts.theme, terminalColumns: opts.terminalColumns, signal: opts.signal,
    commandList: true, wide: true, striped: true, coloredRows: true, fullHeight: true };
  const notify = async (lines: readonly string[]) => {
    await selectOption({ ...common, title: tr("Importazione MCP", "MCP import"), messageView: true, initialDetails: true,
      options: [{ label: "", detail: lines.join("\n"), value: "close" }] });
  };
  const selected = await selectOption({ ...common, title: tr("Importa server MCP", "Import MCP servers"), filterable: true,
    searchPlaceholder: tr("Cerca una sorgente", "Search sources"),
    options: [...mcpImportSources(opts.env, opts.cwd).map(source => ({ label: source.label, detail: source.path, value: source.path })),
      { label: tr("Apri un file di configurazione…", "Open a configuration file…"), detail: "JSON / TOML · mcpServers / mcp_servers / servers", value: "", alwaysVisible: true }] });
  if (!selected || opts.signal.aborted) return;
  let path = selected.value || (await opts.ctl.promptInput(tr("Percorso della configurazione MCP JSON/TOML (Esc annulla)", "MCP JSON/TOML configuration path (Esc cancels)")))?.trim();
  if (!path || opts.signal.aborted) return;
  path = path.replace(/^(["'])([\s\S]*)\1$/, "$2");
  if (path.startsWith("~/")) path = join(homeDirFromEnv(opts.env), path.slice(2));
  if (process.platform !== "win32" && /^[a-z]:[\\/]/i.test(path)) path = `/mnt/${path[0]!.toLowerCase()}/${path.slice(3).replace(/\\/g, "/")}`;
  try {
    const { candidates, skipped } = importMcpCandidates(resolve(opts.cwd, path), opts.cwd);
    if (!candidates.length) {
      await notify([tr("Nessun server MCP importabile nel file.", "No importable MCP servers in this file."), ...skipped]); return;
    }
    const choice = await selectOption({ ...common, title: tr("Scegli i server da importare", "Choose servers to import"),
      hint: tr("Importa e collega · i server locali avviano il comando configurato · i nomi esistenti vengono conservati",
        "Import and connect · local servers start their configured command · existing names are preserved"),
      filterable: true, searchPlaceholder: tr("Cerca un server", "Search servers"),
      options: [{ label: tr("Importa tutti ({count})", "Import all ({count})", { count: candidates.length }),
        detail: tr("Salva in Talos e collega i server", "Save in Talos and connect servers"), value: "*", alwaysVisible: true },
      ...candidates.map(candidate => ({ label: candidate.name,
        detail: candidate.config.command ? `stdio · ${candidate.config.command}` : "Streamable HTTP",
        value: candidate.name }))] });
    if (!choice || opts.signal.aborted) return;
    const result = saveMcpCandidates(opts.env, choice.value === "*" ? candidates : candidates.filter(item => item.name === choice.value));
    opts.ctl.setStatus(tr("Collego i server MCP importati…", "Connecting imported MCP servers…"));
    try { await opts.runtime?.reload(opts.signal); } finally { opts.ctl.setStatus(null); }
    if (opts.signal.aborted) return;
    await notify([
      tr("Importati: {names}", "Imported: {names}", { names: result.imported.join(", ") || "0" }),
      ...(result.conflicts.length ? [tr("Già presenti, conservati: {names}", "Already present, preserved: {names}", { names: result.conflicts.join(", ") })] : []),
      ...result.imported.filter(name => opts.runtime?.errors.has(name)).map(name => `${name}: ${opts.runtime!.errors.get(name)}`),
      ...skipped,
    ]);
  } catch {
    if (!opts.signal.aborted) await notify([tr("Importazione non riuscita. Controlla percorso e formato JSON/TOML della configurazione.",
      "Import failed. Check the configuration path and JSON/TOML format.")]);
  }
}
