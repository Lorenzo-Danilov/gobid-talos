import { parseFrontmatterDocument } from "./frontmatter.js";
import { normalizeHookSpec, type HookSpec } from "../hooks/spec.js";
import { normalizeMcpConfig, type McpConnectionConfig } from "../mcp/config.js";

export interface AgentOptions {
  readonly effort?: string;
  readonly maxTurns?: number;
  readonly autoCompactWindow?: number;
  readonly permissionMode?: "normal" | "acceptEdits" | "auto" | "dontAsk" | "plan";
  readonly memory?: "user" | "project" | "local";
  readonly skills?: readonly string[];
  readonly forkedSkill?: import("../skills/skills.js").Skill;
  readonly hooks?: readonly HookSpec[];
  readonly mcpServers?: Readonly<Record<string, McpConnectionConfig | null>>;
  readonly isolation?: "worktree";
  readonly background?: boolean;
  readonly omitClaudeMd?: boolean;
  readonly initialPrompt?: string;
}

export function agentFrontmatter(raw: string, plugin = false): { fields: Record<string, unknown>; body: string; options: AgentOptions } {
  const { fields, body } = parseFrontmatterDocument(raw);
  if (plugin) for (const key of ["permissionMode", "hooks", "mcpServers", "initialPrompt"]) delete fields[key];
  const options: Record<string, unknown> = {};
  for (const key of ["maxTurns", "autoCompactWindow"]) if (fields[key] !== undefined) {
    const value = fields[key];
    if (!Number.isInteger(value) || Number(value) < (key === "maxTurns" ? 1 : 100000) || Number(value) > (key === "maxTurns" ? 10000 : 1000000)) throw new Error(`Campo agente non valido: ${key}`);
    options[key] = value;
  }
  for (const key of ["background", "omitClaudeMd"]) if (fields[key] !== undefined) {
    if (typeof fields[key] !== "boolean") throw new Error(`Campo agente non valido: ${key}`); options[key] = fields[key];
  }
  for (const [key, allowed] of Object.entries({ effort: ["none", "minimal", "low", "medium", "high", "xhigh", "max"], memory: ["user", "project", "local"], isolation: ["worktree"], permissionMode: ["default", "manual", "normal", "acceptEdits", "auto", "dontAsk", "plan"] })) {
    if (fields[key] !== undefined) {
      if (!allowed.includes(String(fields[key]))) throw new Error(`Campo agente non valido: ${key}`);
      options[key] = key === "permissionMode" && ["default", "manual"].includes(String(fields[key])) ? "normal" : fields[key];
    }
  }
  if (fields["skills"] !== undefined) {
    if (!Array.isArray(fields["skills"]) || fields["skills"].length > 50 || fields["skills"].some(value => typeof value !== "string")) throw new Error("skills dell’agente deve essere una lista di nomi");
    options["skills"] = fields["skills"];
  }
  if (fields["initialPrompt"] !== undefined) {
    if (typeof fields["initialPrompt"] !== "string") throw new Error("initialPrompt non valido"); options["initialPrompt"] = fields["initialPrompt"];
  }
  if (fields["hooks"] !== undefined) {
    const hooks: HookSpec[] = [];
    for (const [event, groups] of Object.entries(fields["hooks"] as Record<string, unknown>)) {
      if (!Array.isArray(groups)) throw new Error("Gruppi hook dell’agente non validi");
      for (const value of groups) {
        const group = value as Record<string, unknown>;
        if (!Array.isArray(group["hooks"])) throw new Error("Hook dell’agente non validi");
        for (const handler of group["hooks"]) hooks.push(normalizeHookSpec({ ...handler, matcher: group["matcher"] ?? "" }, event));
      }
    }
    options["hooks"] = hooks;
  }
  if (fields["mcpServers"] !== undefined) {
    if (!Array.isArray(fields["mcpServers"])) throw new Error("mcpServers dell’agente deve essere una lista");
    const servers: Record<string, McpConnectionConfig | null> = {};
    for (const item of fields["mcpServers"]) {
      if (typeof item === "string") servers[item] = null;
      else if (item && typeof item === "object" && !Array.isArray(item)) for (const [name, config] of Object.entries(item)) servers[name] = normalizeMcpConfig(config);
      else throw new Error("Server MCP dell’agente non valido");
    }
    options["mcpServers"] = servers;
  }
  return { fields, body, options: options as AgentOptions };
}
