import { tr } from "./i18n.js";

interface McpState { readonly errors: ReadonlyMap<string, string>; connected(name: string): boolean }

export function failedMcpServers(global: McpState | undefined, plugin: McpState | undefined): string[] {
  const names: string[] = [];
  for (const [state, fromPlugin] of [[global, false], [plugin, true]] as const) {
    for (const name of state?.errors.keys() ?? []) {
      if (name === "config" || state!.connected(name)) continue;
      const match = fromPlugin ? /^plugin\.([^.]+)\.(.+)$/.exec(name) : null;
      names.push(match ? `${match[2]} (${match[1]})` : name);
    }
  }
  return names;
}

export const MCP_STARTUP_NOTICE_MS = 8000;

export function mcpStartupNotice(names: readonly string[]): string | null {
  if (!names.length) return null;
  return names.length === 1
    ? tr("MCP {name} non connesso · /mcp reconnect all per ricollegarlo", "MCP {name} not connected · /mcp reconnect all to reconnect", { name: names[0]! })
    : tr("{count} server MCP non connessi ({names}) · /mcp reconnect all per ricollegarli", "{count} MCP servers not connected ({names}) · /mcp reconnect all to reconnect",
      { count: String(names.length), names: names.join(", ") });
}
