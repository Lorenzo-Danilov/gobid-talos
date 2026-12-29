import { currentToolName } from "./former-names.js";
import { companyKindOnly, companyPluginFolders } from "./managed-policy.js";
import { agentFrontmatter, type AgentOptions } from "./agent-frontmatter.js";
import { expandPluginValue, promptPluginOptions } from "../plugins/hooks.js";
import { activePlugins } from "../plugins/store.js";

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { talosConfigDir } from "./env-paths.js";
import type { SpawnAgentToolPolicy } from "./types.js";

export interface AgentType extends AgentOptions {
  readonly name: string;
  readonly description: string;
  readonly instructions?: string;
  readonly systemPrompt?:string;
  readonly tools?: SpawnAgentToolPolicy;
  readonly model?: string;
  readonly fork?: boolean;
  readonly source: "builtin" | "project" | "user";
}

const READ_ONLY_DENY = [
  "vault_request", "write_file", "edit_file", "apply_patch", "file_change", "agent", "team_engage", "image_generate", "audio_transcribe", "speech_generate", "video_generate", "memory_save", "memory_delete",
  "skill_create", "danilov_plan", "danilov_mark", "danilov_addtasks", "danilov_note", "danilov_vision",
  "extensions_create", "extensions_load", "extensions_promote", "extensions_to_skill", "extensions_set",
  "skill_install", "plugin_create", "plugin_install", "plugin_manage", "mcp_add", "mcp_manage",
  "hook_create", "hook_manage", "process_stop", "terminal_open", "terminal_write", "terminal_handover", "terminal_close", "monitor", "goal", "schedule", "plugin_marketplace", "mcp_tasks", "mcp_events", "permissions_manage", "sandbox_settings", "workflow", "plugin_eval",
];

export const BUILTIN_AGENT_TYPES: readonly AgentType[] = [
  {
    name: "general-purpose",
    description: "Agente generico per ricerche complesse, codice da cercare in piu' tentativi e compiti in piu' passi. Tutti gli strumenti.",
    source: "builtin",
  },
  {
    name: "Explore",
    description: "Ricerca in sola lettura su molti file, cartelle o convenzioni: riporta la conclusione, non i file. Indica l'ampiezza (media o molto approfondita).",
    instructions: "Sei un agente di ricerca in sola lettura. Cerca, leggi estratti e riporta conclusioni precise con percorso:riga. Non modificare nulla.",
    tools: { deny: READ_ONLY_DENY },
    source: "builtin",
  },
  {
    name: "Plan",
    description: "Architetto in sola lettura: progetta un piano di implementazione passo per passo, file critici e compromessi.",
    instructions: "Sei un architetto software in sola lettura. Studia il codice e restituisci un piano di implementazione passo per passo, "
      + "con i file critici e i compromessi. Non modificare nulla.",
    tools: { deny: READ_ONLY_DENY },
    source: "builtin",
  },
  {
    name: "fork",
    description: "Una copia di te con tutta la conversazione fin qui: per lavoro indipendente che ha bisogno del contesto attuale.",
    fork: true,
    source: "builtin",
  },
];

const CLAUDE_TOOLS: Readonly<Record<string, readonly string[]>> = {
  read: ["read_file"], write: ["write_file"], edit: ["edit_file"], multiedit: ["edit_file"], notebookedit: ["edit_file"],
  bash: ["bash", "bash_output"], grep: ["grep"], glob: ["glob"], ls: ["list_dir"], webfetch: ["web_fetch"],
  todowrite: ["danilov_plan", "danilov_mark", "danilov_addtasks"], task: ["agent"], agent: ["agent"],
  askuserquestion: ["ask_user"], sendmessage: ["send_message"],
};

function mapToolNames(list: readonly string[]): string[] {
  const out = new Set<string>();
  for (const raw of list) {
    const name = currentToolName(raw.trim());
    if (!name || name === "*") continue;
    for (const mapped of CLAUDE_TOOLS[name.toLowerCase()] ?? [name]) out.add(mapped);
  }
  return [...out];
}

function trimUnquote(value: string): string {
  const v = value.trim();
  return v.length >= 2 && ((v[0] === '"' && v.at(-1) === '"') || (v[0] === "'" && v.at(-1) === "'")) ? v.slice(1, -1) : v;
}

export function parseAgentFile(raw: string, fallbackName: string, source: AgentType["source"], plugin = false): AgentType | null {
  if (!raw.startsWith("---")) return null;
  const parsed = agentFrontmatter(raw, plugin);
  const fields = new Map<string, string[]>();
  for (const [key, value] of Object.entries(parsed.fields)) fields.set(key.toLowerCase(), Array.isArray(value) ? value.map(String) : typeof value === "string" ? (key.toLowerCase().includes("tools") ? value.split(",").map(trimUnquote) : [value]) : []);
  const one = (key: string): string => (fields.get(key) ?? []).join(", ").trim();
  const name = one("name") || fallbackName;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(name)) return null;
  const allow = mapToolNames(fields.get("tools") ?? []);
  const deny = mapToolNames([...(fields.get("disallowedtools") ?? []), ...(fields.get("disallowed-tools") ?? [])]);
  const model = one("model");
  const body = parsed.body.trim();
  return {
    ...parsed.options, name,
    description: one("description") || `Agente ${name}`,
    ...(body ? { instructions: body.slice(0, 20_000) } : {}),
    ...(allow.length || deny.length ? { tools: { ...(allow.length ? { allow } : {}), ...(deny.length ? { deny } : {}) } } : {}),
    ...(model && model !== "inherit" ? { model } : {}),
    source,
  };
}

export interface AgentFile { readonly file: string; readonly type: AgentType | null }

export function readAgentFiles(dir: string, source: AgentType["source"]): readonly AgentFile[] {
  if (!existsSync(dir)) return [];
  const out: AgentFile[] = [];
  let names: string[];
  try { names = readdirSync(dir).filter((name) => name.endsWith(".md")).sort(); } catch { return []; }
  for (const name of names.slice(0, 200)) {
    const path = join(dir, name);
    try {
      const stat = statSync(path);
      if (!stat.isFile() || stat.size > 64_000) continue;
      out.push({ file: name, type: parseAgentFile(readFileSync(path, "utf8"), name.replace(/\.md$/, ""), source) });
    } catch { }
  }
  return out;
}

const readAgentDir = (dir: string, source: AgentType["source"]): readonly AgentType[] => readAgentFiles(dir, source).flatMap(({ type }) => type ? [type] : []);

export function loadAgentTypes(cwd: string, env: NodeJS.ProcessEnv = process.env, includeProject = true): readonly AgentType[] {
  const home = env["HOME"] || env["USERPROFILE"] || homedir();
  const closed = companyKindOnly(env, "agents"), folders = companyPluginFolders(env);
  const pluginTypes = activePlugins(env).filter(({ plugin }) => !closed || folders.includes(plugin.root)).flatMap(({ plugin, record }) => plugin.agents.flatMap(file => {
    try {
      const agent = parseAgentFile(readFileSync(file, "utf8"), file.replace(/.*[\\/]/, "").replace(/\.md$/, ""), "user", true);
      const options = { ...Object.fromEntries(Object.entries(plugin.userConfig).flatMap(([key, field]) => (field as Record<string, unknown>)["default"] === undefined ? [] : [[key, String((field as Record<string, unknown>)["default"])]])), ...record.options };
      if (agent) { delete (agent as unknown as Record<string, unknown>)["permissionMode"]; delete (agent as unknown as Record<string, unknown>)["hooks"]; delete (agent as unknown as Record<string, unknown>)["mcpServers"]; delete (agent as unknown as Record<string, unknown>)["initialPrompt"]; }
      return agent ? [{ ...agent, name: `${plugin.name}:${agent.name}`, instructions: agent.instructions ? expandPluginValue(agent.instructions, plugin.root, join(talosConfigDir(env), "plugins", ".data", plugin.name), promptPluginOptions(plugin.userConfig, options)) : undefined }] : [];
    } catch { return []; }
  }));
  const layers = [
    BUILTIN_AGENT_TYPES, pluginTypes,
    ...(closed ? [] : [readAgentDir(join(home, ".claude", "agents"), "user"), readAgentDir(join(talosConfigDir(env), "agents"), "user")]),
    ...(includeProject && !closed ? [readAgentDir(join(cwd, ".claude", "agents"), "project"), readAgentDir(join(cwd, ".talos", "agents"), "project")] : []),
  ];
  const byName = new Map<string, AgentType>();
  for (const layer of layers) for (const type of layer) byName.set(type.name.toLowerCase(), type);
  return [...byName.values()];
}

export function findAgentType(types: readonly AgentType[], name: string | undefined): AgentType | undefined {
  const wanted = (name || "general-purpose").trim().toLowerCase();
  return types.find((type) => type.name.toLowerCase() === wanted);
}
