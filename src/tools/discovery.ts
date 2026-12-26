import { describeTools } from "../extensions/tool-descriptions.js";
import type { Tool } from "../core/types.js";

export const DISCOVERY_TOOL_NAMES: ReadonlySet<string> = new Set([
  "tool_list",
  "tool_search",
  "tool_describe",
  "tool_invoke",
]);

export const LEGACY_DISCOVERY_TOOL_NAMES: ReadonlySet<string> = new Set([
  "tool_list", "tool_describe", "tool_invoke",
]);

export const ESSENTIAL_TOOL_NAMES: ReadonlySet<string> = new Set([
  "tool_search",
  "read_file", "write_file", "edit_file",
  "bash", "bash_output", "run_program", "output_page", "recall", "ask_user",
  "gobidgroup_plan", "gobidgroup_mark", "gobidgroup_status", "gobidgroup_vision",
  "workspace_sessions",
  "team_engage",
  "agent", "send_message", "list_agents",
  "memory_save", "memory_read", "memory_delete",
]);

export const CLI_DIRECT_TOOL_NAMES: ReadonlySet<string> = new Set([
  ...ESSENTIAL_TOOL_NAMES, "skill_search", "skill_load", "skill_create",
]);
export const FILE_DISCOVERY_TOOL_NAMES = ["list_dir", "glob", "grep", "file_activity"] as const;

type DiscoveryRegistry = NonNullable<Parameters<Tool["handler"]>[1]["tools"]>;

export function toolInventory(tools: DiscoveryRegistry): readonly ReturnType<DiscoveryRegistry["catalog"]>[number][] {
  const direct = typeof tools.defs === "function" ? tools.defs() : [];
  const byName = new Map<string, ReturnType<DiscoveryRegistry["catalog"]>[number]>();
  for (const tool of [...direct, ...tools.catalog()]) byName.set(tool.name, tool);
  return [...byName.values()];
}

export const toolListTool: Tool = {
  name: "tool_list",
  description: "Elenca tutti i tool disponibili, sia diretti sia on demand. Usa tool_describe per lo schema.",
  schema: {
    type: "object",
    properties: {
      limit: { type: "number", description: "numero massimo di nomi (default 100)" },
      offset: { type: "integer", minimum: 0, description: "riprende l'inventario da next_offset (default 0)" },
    },
  },
  handler: async (input, ctx) => {
    if (!ctx.tools) return "catalogo non disponibile in questo contesto";
    const requested = typeof input["limit"] === "number" && Number.isFinite(input["limit"]) ? Math.floor(input["limit"]) : 100;
    const limit = Math.max(1, Math.min(requested, 200));
    const rawOffset = input["offset"] ?? 0;
    if (typeof rawOffset !== "number" || !Number.isSafeInteger(rawOffset) || rawOffset < 0) {
      return { output: "errore: offset deve essere un intero non negativo", isError: true };
    }
    const offset = rawOffset;
    const catalog = [...toolInventory(ctx.tools)].sort((a, b) => a.name.localeCompare(b.name));
    const end = Math.min(offset + limit, catalog.length);
    const truncated = end < catalog.length;
    return JSON.stringify({
      total: catalog.length,
      tools: catalog.slice(offset, end).map((tool) => tool.name),
      truncated,
      ...(truncated || offset ? { next_offset: truncated ? end : null } : {}),
    });
  },
};

export const toolDescribeTool: Tool = {
  name: "tool_describe",
  description: "Restituisce descrizione e schema di un tool trovato con tool_list o tool_search.",
  schema: {
    type: "object",
    properties: {
      name: { type: "string", description: "nome esatto del tool" },
    },
    required: ["name"],
  },
  handler: async (input, ctx) => {
    if (!ctx.tools) return "catalogo non disponibile in questo contesto";
    const name = String(input["name"] ?? "").trim();
    if (!name) return "errore: nome strumento mancante";
    const found = toolInventory(ctx.tools).find((tool) => tool.name === name);
    if (!found) return `strumento non disponibile: ${name} (usa tool_list o tool_search)`;
    return JSON.stringify((await describeTools(ctx.tools, [found], ctx.signal, ctx))[0], null, 2);
  },
};
