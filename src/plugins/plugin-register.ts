import { readFileSync } from "node:fs";
import { relative } from "node:path";
import type { MiddlewareRegistry } from "../extensions/middleware.js";
import type { PluginDescriptor } from "./manifest.js";

type Data = Record<string, unknown>;

function scanMatches(files: readonly string[], pattern: RegExp): string[] {
  const found = new Set<string>();
  for (const file of files) {
    let text = "";
    try { text = readFileSync(file, "utf8").slice(0, 512000); } catch { continue; }
    for (const match of text.matchAll(pattern)) found.add(match[1]!);
  }
  return [...found].sort();
}

export function pluginRegisterInput(plugin: PluginDescriptor, tier: string): Data {
  const modules = plugin.modules ?? [];
  const events = scanMatches(modules, /\bon\(\s*['"`]([a-zA-Z*][\w.<>*]*)['"`]/g);
  const calls = scanMatches(modules, /\$\.([a-z][a-zA-Z]*\.[a-zA-Z]+)\s*\(/g);
  return {
    name: plugin.name, tier, root: plugin.root, ...(plugin.version ? { version: plugin.version } : {}), provenance: "local",
    uses: { events, calls },
    provides: {
      modules: modules.map(path => ({ path: "./" + relative(plugin.root, path).replaceAll("\\", "/") })),
      hooks: plugin.hooks.map(hook => ({ ...hook } as unknown as Data)),
      mcpServers: Object.entries(plugin.mcp).map(([name, config]) => ({ name, type: (config as Data).type === "http" || (config as Data).url ? "http" : "stdio",
        target: String((config as Data).url ?? (config as Data).command ?? "") })),
      lspServers: Object.keys(plugin.lsp ?? {}).map(name => ({ name, command: String(((plugin.lsp ?? {})[name] as Data | undefined)?.command ?? "") })),
      skills: plugin.skills.map(path => ({ path: "./" + relative(plugin.root, path).replaceAll("\\", "/") })),
      agents: plugin.agents.map(path => ({ path: "./" + relative(plugin.root, path).replaceAll("\\", "/") })),
    },
    unread: [],
    hosts: { named: [], unread: [] },
  };
}

export async function raisePluginRegister(registry: MiddlewareRegistry | undefined, plugin: PluginDescriptor, tier: string, signal: AbortSignal): Promise<void> {
  if (!registry?.has("plugin.register")) return;
  const input = pluginRegisterInput(plugin, tier);
  const result = await registry.dispatch("plugin.register", input, async final => {
    if (final.name !== plugin.name || final.root !== plugin.root) throw new Error("plugin.register: identita' del plugin immutabile");
    return { allow: true };
  }, { signal });
  const refuse = result && typeof result === "object" ? (result as Data).refuse ?? (result as Data).deny : undefined;
  if (typeof refuse === "string") throw new Error(`Plugin ${plugin.name} rifiutato da una mod: ${refuse}`);
}
