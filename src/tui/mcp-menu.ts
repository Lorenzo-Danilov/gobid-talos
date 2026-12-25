import { stdin, stdout } from "node:process";
import type { ToolRegistry } from "../tools/registry.js";
import type { TuiTheme } from "./branding.js";
import { mcpList } from "./capability-lists.js";
import { tr } from "./i18n.js";
import { plainText, oneLine } from "./terminal-text.js";
import { selectOption } from "./selector.js";
import { openProjectServer, projectServerLines, projectServerName, projectServerOptions, type ProjectServersView } from "./mcp-project-menu.js";
import type { McpRuntime } from "../mcp/runtime.js";

export interface McpServerItem {
  readonly name: string;
  readonly tools: readonly { name: string; fullName: string; description: string; schema: Readonly<Record<string, unknown>>; deferred: boolean }[];
}

export function mcpServers(registry: ToolRegistry): readonly McpServerItem[] {
  const groups = new Map<string, McpServerItem["tools"][number][]>();
  for (const name of registry.names()) {
    const match = /^mcp__(.+?)__(.+)$/.exec(name) ?? /^([\w-]+)\.([\w.-]+)$/.exec(name);
    const tool = registry.get(name);
    if (!match || !tool) continue;
    const tools = groups.get(match[1]!) ?? [];
    tools.push({ name: match[2]!, fullName: name, description: oneLine(tool.description), schema: tool.inputSchema,
      deferred: registry.isDeferred(name) });
    groups.set(match[1]!, tools);
  }
  return [...groups].sort(([a], [b]) => a.localeCompare(b)).map(([name, tools]) => ({ name,
    tools: tools.sort((a, b) => a.name.localeCompare(b.name)) }));
}

export function mcpToolDetails(server: string, tool: McpServerItem["tools"][number]): string {
  return [oneLine(server), oneLine(tool.fullName), tool.description,
    tool.deferred ? tr("Disponibile su richiesta", "Available on demand") : tr("Registrato nella sessione", "Registered in this session"),
    "", tr("Parametri di ingresso", "Input parameters"), plainText(JSON.stringify(tool.schema, null, 2)),
  ].join("\n");
}

export interface ManagedMcpServer { readonly name: string; readonly detail: string; readonly state?: "connected" | "disconnected" | "resting" | "disabled" }

export function managedServerOption(server: ManagedMcpServer) {
  const mark = server.state === "connected" ? "✓ " : server.state === "disconnected" ? "× " : server.state === "disabled" || server.state === "resting" ? "○ " : "";
  const tone = server.state === "connected" ? "success" as const : server.state === "disconnected" ? "error" as const : undefined;
  return { key: server.name, label: mark + oneLine(server.name), detail: oneLine(server.detail), value: server.name, ...(tone ? { tone } : {}) };
}

interface McpMenuOptions {
  readonly project?: ProjectServersView & { readonly runtime?: McpRuntime };
  readonly onAdd?: () => Promise<void>;
  readonly managedServers?: () => readonly ManagedMcpServer[];
  readonly onManageServer?: (name: string) => Promise<void>;
  readonly onImport?: () => Promise<void>;
  readonly connectionErrors?: ReadonlyMap<string, string>;
  readonly tools: ToolRegistry;
  readonly server?: string;
  readonly theme: TuiTheme;
  readonly signal: AbortSignal;
  readonly terminalColumns: () => number;
  readonly ctl: { pause(): void; resume(): void; write(text: string): void; setOverlay(lines: string[] | null): void };
  readonly show: (title: string, lines: readonly string[]) => Promise<void>;
}

export async function showMcpMenu(opts: McpMenuOptions): Promise<void> {
  const servers = mcpServers(opts.tools);
  const interactive = Boolean(stdin.isTTY && stdout.isTTY && typeof stdin.setRawMode === "function");
  const common = { ctl: opts.ctl, theme: opts.theme, signal: opts.signal, terminalColumns: opts.terminalColumns,
    mouse: true, wide: true, commandList: true, striped: true, coloredRows: true, fullHeight: true, labelRatio: .3 };
  const showMessage = async (title: string, lines: readonly string[]): Promise<void> => {
    if (!interactive) { await opts.show(title, lines); return; }
    await selectOption({ ...common, title, initialDetails: true, messageView: true,
      options: [{ label: "", detail: lines.join("\n"), value: "message" }] });
  };
  const requested = opts.server ? servers.find(server => server.name === opts.server)
    ?? (opts.managedServers?.().some(server => server.name === opts.server) ? { name: opts.server, tools: [] } : undefined) : undefined;
  if (opts.server && !requested) {
    await showMessage("MCP", [tr("Server non trovato: {name}", "Server not found: {name}", { name: oneLine(opts.server) }),
      ...servers.map(server => oneLine(server.name))]);
    return;
  }
  if ((!servers.length && !opts.onImport && !opts.onAdd && !opts.managedServers?.().length && !opts.project) || !interactive) {
    const inventory = mcpList(opts.tools);
    await showMessage(inventory.title, requested ? requested.tools.map(tool => mcpToolDetails(requested.name, tool)) : [...inventory.lines, ...(opts.project ? projectServerLines(opts.project) : [])]);
    return;
  }
  while (!opts.signal.aborted) {
    const selected = requested ? { value: requested.name } : await selectOption({ ...common, title: "MCP", filterable: true,
      searchPlaceholder: tr("Cerca un server MCP", "Search MCP servers"),
      hint: opts.managedServers?.().length ? tr("Server configurati · accesso e connessione dal dettaglio", "Configured servers · sign-in and connection in server details")
        : mcpServers(opts.tools).length ? tr("Strumenti registrati nella sessione", "Tools registered in this session")
        : tr("I server MCP danno a Talos nuovi strumenti. Non ne hai ancora collegati", "MCP servers give Talos new tools. You have not connected any yet"),
      options: [
        ...(opts.onAdd ? [{ label: tr("[ Aggiungi server MCP ]", "[ Add MCP server ]"), detail: tr("Collega un servizio web o un programma del computer", "Connect a web service or a program on this computer"), value: "\0add", alwaysVisible: true }] : []),
        ...(opts.onImport ? [{ key: "import", label: tr("[ Importa server MCP ]", "[ Import MCP servers ]"),
          detail: "Codex · Claude Code · Cursor · VS Code · Gemini · file", value: "\0import", alwaysVisible: true, tone: "action" as const }] : []),
        ...(opts.project ? projectServerOptions(opts.project, opts.managedServers?.().map(server => server.name)) : []),
        ...(opts.managedServers?.() ?? []).map(managedServerOption),
        ...mcpServers(opts.tools).filter(server => !opts.managedServers?.().some(item => item.name === server.name)).map(server => ({ key: server.name, label: oneLine(server.name),
          detail: tr("{count} strumenti", "{count} tools", { count: server.tools.length }), value: server.name, tone: "success" as const })),
        ...[...(opts.connectionErrors ?? [])].filter(([name]) => !opts.managedServers?.().some(item => item.name === name)).map(([name, detail]) => ({ key: `error:${name}`, label: `× ${name}`,
          detail, value: `\0error:${name}`, tone: "error" as const })),
      ] });
    if (!selected) return;
    if (selected.value === "\0add") { await opts.onAdd?.(); continue; }
    if (selected.value === "\0import") { await opts.onImport?.(); continue; }
    const projectName = opts.project && projectServerName(selected.value);
    if (projectName !== undefined && opts.project) { await openProjectServer(projectName, { ...opts, ...opts.project }); continue; }
    if (opts.onManageServer && opts.managedServers?.().some(server => server.name === selected.value)) {
      await opts.onManageServer(selected.value); if (requested) return; continue;
    }
    if (selected.value.startsWith("\0error:")) {
      await showMessage(selected.value.slice(7), [opts.connectionErrors?.get(selected.value.slice(7)) ?? ""]); continue;
    }
    while (!opts.signal.aborted) {
      const server = mcpServers(opts.tools).find(item => item.name === selected.value);
      if (!server) break;
      const chosen = await selectOption({ ...common, title: `MCP · ${oneLine(server.name)}`, filterable: true,
        searchPlaceholder: tr("Cerca uno strumento", "Search tools"),
        options: server.tools.map(tool => ({ key: tool.fullName, label: oneLine(tool.name), detail: tool.description, value: tool.fullName })) });
      if (!chosen) break;
      const tool = mcpServers(opts.tools).find(item => item.name === server.name)?.tools.find(item => item.fullName === chosen.value);
      if (!tool) continue;
      await selectOption({ ...common, title: `MCP · ${oneLine(server.name)} · ${oneLine(tool.name)}`, initialDetails: true,
        options: [{ label: oneLine(tool.name), detail: mcpToolDetails(server.name, tool), value: tool.fullName }] });
    }
    if (requested) return;
  }
}
