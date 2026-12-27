import { foldAccents } from "../gobidgroup/lexical-search.js";
import type { Coords, ToolPoint, ToolSpace } from "./tool-space.js";

export const DEFAULT_AXES = [
  "lettura", "scrittura", "ricerca", "file", "shell", "rete", "browser", "desktop", "piano",
  "memoria", "agenti", "utente", "estensioni", "segreti", "automazione", "codice", "media",
] as const;

export type DefaultAxis = (typeof DEFAULT_AXES)[number];
type AxisCoords = Readonly<Partial<Record<DefaultAxis, number>>>;

export type PointSource = "project" | "default" | "auto";

export interface ToolFacts {
  readonly name: string;
  readonly description?: string;
  readonly capabilities?: readonly string[];
}

export const DEFAULT_COORDS: Readonly<Record<string, AxisCoords>> = {
  read_file: { lettura: 1, file: 0.8, media: 0.2 },
  write_file: { scrittura: 1, file: 0.8 },
  edit_file: { scrittura: 1, file: 0.8, codice: 0.3 },
  grep: { ricerca: 1, file: 0.6, lettura: 0.4, codice: 0.3 },
  glob: { ricerca: 1, file: 0.8 },
  list_dir: { lettura: 0.8, file: 1 },
  file_activity: { file: 0.8, lettura: 0.6, agenti: 0.5 },
  file_stat: { file: 1, lettura: 0.7 },
  output_page: { lettura: 1, memoria: 0.3 },
  bash: { shell: 1, scrittura: 0.3, lettura: 0.3 },
  bash_bg: { shell: 1, automazione: 0.4 },
  bash_output: { shell: 0.9, lettura: 0.6, automazione: 0.3 },
  process_monitor: { shell: 0.9, lettura: 0.7 },
  process_stop: { shell: 0.9, scrittura: 0.4 },
  terminal_open: { shell: 0.7, utente: 0.5 },
  terminal_read: { shell: 0.6, lettura: 0.5, utente: 0.4 },
  terminal_write: { shell: 0.6, scrittura: 0.6, utente: 0.4 },
  terminal_handover: { shell: 0.6, utente: 0.8, segreti: 0.5 },
  terminal_close: { shell: 0.7, utente: 0.3, automazione: 0.3 },
  process_run: { shell: 1 },
  run_program: { shell: 0.7, automazione: 0.6, codice: 0.3 },
  command_run: { shell: 0.6, estensioni: 0.6 },
  wait: { automazione: 1, shell: 0.3 },
  monitor: { automazione: 1, shell: 0.4, lettura: 0.4 },
  now: { lettura: 0.5, automazione: 0.3 },
  web_fetch: { rete: 1, lettura: 0.6 },
  browser_open: { browser: 1, rete: 0.6 },
  browser_read: { browser: 1, lettura: 0.6 },
  browser_click: { browser: 1, scrittura: 0.4 },
  browser_type: { browser: 1, scrittura: 0.5 },
  browser_screenshot: { browser: 1, media: 0.7, lettura: 0.3 },
  browser_close: { browser: 1 },
  computer_status: { desktop: 1, lettura: 0.4 },
  computer_processes: { desktop: 1, ricerca: 0.6 },
  computer_attach: { desktop: 1, lettura: 0.3 },
  computer_detach: { desktop: 1 },
  computer_launch: { desktop: 1, shell: 0.3 },
  computer_open_path: { desktop: 1, file: 0.5 },
  computer_inspect: { desktop: 1, lettura: 0.7 },
  computer_snapshot: { desktop: 1, media: 0.7, lettura: 0.4 },
  computer_screenshot: { desktop: 1, media: 0.7, lettura: 0.4 },
  computer_activate: { desktop: 1, scrittura: 0.4, lettura: 0.2 },
  computer_click: { desktop: 1, scrittura: 0.5, media: 0.1 },
  computer_drag: { desktop: 1, scrittura: 0.5, media: 0.2 },
  computer_scroll: { desktop: 1, scrittura: 0.2, lettura: 0.3 },
  computer_key: { desktop: 1, scrittura: 0.5, automazione: 0.2 },
  computer_fill: { desktop: 1, scrittura: 0.7 },
  computer_type: { desktop: 1, scrittura: 0.6, automazione: 0.2 },
  computer_batch: { desktop: 1, scrittura: 0.5, automazione: 0.5 },
  computer_control: { desktop: 1, scrittura: 0.4, automazione: 0.6 },
  computer_wait: { desktop: 1, automazione: 0.5 },
  computer_window_place: { desktop: 1, scrittura: 0.4, automazione: 0.5 },
  computer_volume: { desktop: 1, media: 0.4, scrittura: 0.3 },
  gobidgroup_plan: { piano: 1, scrittura: 0.4, utente: 0.2 },
  gobidgroup_mark: { piano: 1, scrittura: 0.5 },
  gobidgroup_vision: { piano: 1, utente: 0.5, scrittura: 0.3 },
  gobidgroup_status: { piano: 1, lettura: 0.6 },
  gobidgroup_note: { piano: 0.9, memoria: 0.5, scrittura: 0.3 },
  gobidgroup_addtasks: { piano: 1, scrittura: 0.4 },
  gobidgroup_skill: { piano: 0.7, estensioni: 0.6 },
  work_queue: { piano: 0.8, agenti: 0.6, automazione: 0.4 },
  ram_plan: { piano: 1, agenti: 0.4, scrittura: 0.3 },
  ram_status: { piano: 1, lettura: 0.6, agenti: 0.3 },
  ram_take: { piano: 1, agenti: 0.4, lettura: 0.3 },
  ram_submit: { piano: 1, agenti: 0.4, scrittura: 0.5 },
  ram_judge: { piano: 1, agenti: 0.5, lettura: 0.3 },
  ram_decide: { piano: 1, agenti: 0.5, scrittura: 0.3 },
  ram_propose: { piano: 1, agenti: 0.7, scrittura: 0.3 },
  ram_ask: { piano: 0.6, agenti: 1, scrittura: 0.3, lettura: 0.2 },
  ram_tell: { piano: 0.6, agenti: 1, scrittura: 0.3 },
  ram_hear: { piano: 0.6, agenti: 1, lettura: 0.4 },
  memory_save: { memoria: 1, scrittura: 0.6 },
  memory_read: { memoria: 1, lettura: 0.6, ricerca: 0.4 },
  memory_delete: { memoria: 1, scrittura: 0.5 },
  recall: { memoria: 1, ricerca: 0.7 },
  session_actions: { memoria: 0.8, ricerca: 0.7, lettura: 0.6, agenti: 0.3 },
  user_profile: { memoria: 0.9, utente: 0.7 },
  self_improve_deep: { memoria: 0.8, automazione: 0.5 },
  agent: { agenti: 1, automazione: 0.3 },
  send_message: { agenti: 1, scrittura: 0.3 },
  list_agents: { agenti: 1, lettura: 0.6 },
  agent_stop: { agenti: 1 },
  agent_register: { agenti: 1, estensioni: 0.5, scrittura: 0.3 },
  mod_agent_spawn: { agenti: 1, estensioni: 0.5, automazione: 0.3 },
  mod_agent_list: { agenti: 1, estensioni: 0.5, lettura: 0.4 },
  team_engage: { agenti: 1, piano: 0.4 },
  team_say: { agenti: 1, scrittura: 0.3, piano: 0.2 },
  team_inbox: { agenti: 1, lettura: 0.4 },
  team_wait: { agenti: 1, automazione: 0.5 },
  team_report: { agenti: 1, lettura: 0.6, piano: 0.3 },
  workspace_sessions: { agenti: 1, file: 0.3 },
  model_complete: { agenti: 0.6, automazione: 0.4 },
  ask_user: { utente: 1 },
  project_instructions: { scrittura: 0.8, utente: 0.6, file: 0.4 },
  suggest_prompt: { utente: 0.9, piano: 0.2 },
  prompt_submit: { utente: 0.7, estensioni: 0.6 },
  skill_search: { estensioni: 1, ricerca: 0.7 },
  skill_load: { estensioni: 1, lettura: 0.5 },
  skill_invoke: { estensioni: 1, lettura: 0.3, agenti: 0.3 },
  skill_create: { estensioni: 1, scrittura: 0.8, file: 0.3 },
  skill_install: { estensioni: 1, scrittura: 0.5, file: 0.3, rete: 0.2 },
  plugins_list: { estensioni: 1, lettura: 0.6 },
  plugin_create: { estensioni: 1, scrittura: 0.7, codice: 0.4 },
  plugin_install: { estensioni: 1, scrittura: 0.8, rete: 0.2 },
  plugin_manage: { estensioni: 1, scrittura: 0.4, lettura: 0.4 },
  plugin_marketplace: { estensioni: 1, scrittura: 0.4, rete: 0.5, ricerca: 0.3 },
  plugin_eval: { estensioni: 1, automazione: 0.4 },
  mcp_add: { estensioni: 1, rete: 0.5, scrittura: 0.6 },
  mcp_manage: { estensioni: 1, rete: 0.5, scrittura: 0.5 },
  mcp_list: { estensioni: 1, rete: 0.4, lettura: 0.6 },
  mcp_list_prompts: { estensioni: 0.9, rete: 0.5, lettura: 0.6, ricerca: 0.3 },
  mcp_get_prompt: { estensioni: 0.9, rete: 0.5, lettura: 0.8 },
  mcp_list_resources: { estensioni: 0.9, rete: 0.5, lettura: 0.6, ricerca: 0.3, file: 0.3 },
  mcp_read_resource: { estensioni: 0.9, rete: 0.5, lettura: 0.8, file: 0.3 },
  mcp_read_skill: { estensioni: 1, rete: 0.5, lettura: 0.8 },
  mcp_tasks: { estensioni: 0.8, rete: 0.4, automazione: 0.5 },
  mcp_events: { estensioni: 0.8, rete: 0.5, automazione: 0.7 },
  hooks_list: { estensioni: 1, automazione: 0.5, lettura: 0.6 },
  hook_create: { estensioni: 1, automazione: 0.6, scrittura: 0.7 },
  hook_manage: { estensioni: 1, automazione: 0.6, scrittura: 0.5, lettura: 0.3 },
  extensions_list: { estensioni: 1, lettura: 0.6, file: 0.2 },
  extensions_inspect: { estensioni: 1, lettura: 0.7, codice: 0.3 },
  extensions_create: { estensioni: 1, scrittura: 0.7, codice: 0.3 },
  extensions_load: { estensioni: 1, scrittura: 0.5, file: 0.3 },
  extensions_set: { estensioni: 1, scrittura: 0.5 },
  extensions_promote: { estensioni: 1, scrittura: 0.5, file: 0.5 },
  extensions_to_skill: { estensioni: 1, scrittura: 0.6, file: 0.4 },
  reload_extensions: { estensioni: 1, scrittura: 0.4, file: 0.3 },
  tool_search: { estensioni: 0.8, ricerca: 1 },
  tool_list: { estensioni: 0.8, lettura: 0.7, ricerca: 0.2 },
  tool_describe: { estensioni: 0.8, lettura: 0.8 },
  tool_invoke: { estensioni: 0.8, shell: 0.3 },
  tool_space_set: { estensioni: 0.8, scrittura: 0.6, ricerca: 0.3 },
  vault_list: { segreti: 1, lettura: 0.5 },
  vault_request: { segreti: 1, utente: 0.6 },
  vault_generate: { segreti: 1, scrittura: 0.5 },
  vault_env_import: { segreti: 1, file: 0.6, lettura: 0.4 },
  permissions_manage: { segreti: 0.9, scrittura: 0.5 },
  sandbox_settings: { segreti: 0.8, shell: 0.5 },
  environment_get: { segreti: 0.8, lettura: 0.5, shell: 0.3 },
  environment_set: { segreti: 0.8, scrittura: 0.5, shell: 0.3 },
  settings_read: { lettura: 0.8, segreti: 0.3, estensioni: 0.3 },
  configuration_set: { scrittura: 0.8, segreti: 0.3, estensioni: 0.3 },
  schedule: { automazione: 1 },
  goal: { automazione: 1, piano: 0.5 },
  workflow: { automazione: 1, agenti: 0.4 },
  architecture_map: { codice: 1, lettura: 0.6 },
  code_map: { codice: 1, ricerca: 0.6, lettura: 0.4 },
  code_search: { codice: 0.5, ricerca: 0.9, agenti: 0.6, lettura: 0.4 },
  mermaid_render: { media: 1, codice: 0.4 },
  market_compare: { ricerca: 0.6, rete: 0.4, lettura: 0.3 },
  image_generate: { media: 1, scrittura: 0.5 },
  speech_generate: { media: 1, scrittura: 0.5, rete: 0.2 },
  video_generate: { media: 1, scrittura: 0.5, rete: 0.3 },
  audio_transcribe: { media: 1, lettura: 0.7 },
};

const FAMILY_AXES: Readonly<Record<string, AxisCoords>> = {
  files: { file: 1 }, process: { shell: 1 }, output: { lettura: 1 }, web: { rete: 1 },
  browser: { browser: 1, rete: 0.4 }, image: { media: 1 }, code: { codice: 1 },
  plan: { piano: 1 }, branches: { piano: 1, agenti: 0.4 }, memory: { memoria: 1 },
  agents: { agenti: 1 }, team: { agenti: 1 }, workspace: { agenti: 1 },
  user: { utente: 1 }, chat: { utente: 1 },
  skills: { estensioni: 1 }, plugins: { estensioni: 1 }, mcp: { estensioni: 1, rete: 0.4 },
  hooks: { estensioni: 1, automazione: 0.5 }, extensions: { estensioni: 1 }, toolspace: { estensioni: 1 },
  vault: { segreti: 1 }, secrets: { segreti: 1 }, security: { segreti: 1 },
  automation: { automazione: 1 }, monitor: { automazione: 1 }, market: { ricerca: 1 },
};

const KEYWORDS: Readonly<Record<DefaultAxis, readonly string[]>> = {
  lettura: ["read", "legg", "lettur", "elenc", "list", "mostra", "show", "inspect", "ispezion", "get", "view", "stat", "describe", "descriv", "status"],
  scrittura: ["write", "scriv", "edit", "modific", "crea", "create", "set", "save", "salv", "delete", "cancell", "rimuov", "remove", "update", "aggiorn", "add", "aggiung", "install", "manage"],
  ricerca: ["search", "cerc", "ricerc", "find", "trov", "query", "grep", "glob", "recall", "lookup"],
  file: ["file", "director", "cartell", "path", "percors", "folder", "workspace"],
  shell: ["shell", "bash", "comand", "command", "process", "terminal", "exec", "esegu", "run", "script"],
  rete: ["http", "https", "url", "web", "fetch", "api", "rete", "network", "download", "scaric", "deploy", "server", "remote", "remot"],
  browser: ["browser", "pagin", "page", "chromium", "click", "dom"],
  desktop: ["desktop", "finestr", "window", "schermo", "screen", "mouse", "tastier", "keyboard", "computer"],
  piano: ["plan", "piano", "task", "attivit", "todo", "step", "passagg", "ramo", "branch", "issue", "ticket"],
  memoria: ["memor", "ricord", "remember", "note", "nota"],
  agenti: ["agent", "team", "collaborator", "squadra", "session", "subagent", "deleg"],
  utente: ["user", "utent", "ask", "chied", "domand", "prompt", "consens"],
  estensioni: ["plugin", "skill", "mcp", "hook", "extension", "estension", "marketplace"],
  segreti: ["secret", "segret", "vault", "password", "token", "credenz", "credential", "permission", "permess", "sandbox", "env", "ambient", "environment"],
  automazione: ["schedul", "cron", "monitor", "wait", "attend", "workflow", "background", "event"],
  codice: ["code", "codice", "architett", "architect", "simbol", "symbol", "modul", "import", "graph", "graf", "wiki", "lint", "test"],
  media: ["image", "immagin", "png", "screenshot", "visiv", "video", "audio"],
};

const CAPABILITY_WEIGHT = 4;
const VERB_WEIGHT = 2;
const NAME_WEIGHT = 3;
const MIN_SHARE = 0.2;
const MAX_AUTO_AXES = 5;

function foldedWords(text: string): string[] {
  return foldAccents(text.toLowerCase()).split(/[^a-z0-9]+/).filter(Boolean);
}

function axesOf(word: string): DefaultAxis[] {
  return DEFAULT_AXES.filter((axis) => KEYWORDS[axis].some((root) => word === root || (root.length >= 4 && word.startsWith(root))));
}

export function autoCoords(tool: ToolFacts): Coords {
  const score = new Map<string, number>();
  const add = (axis: string, weight: number) => score.set(axis, (score.get(axis) ?? 0) + weight);
  for (const capability of tool.capabilities ?? []) {
    const parts = capability.split(".");
    for (const [axis, weight] of Object.entries(FAMILY_AXES[parts[0] ?? ""] ?? {})) add(axis, CAPABILITY_WEIGHT * weight);
    for (const word of foldedWords(parts.slice(1).join(" "))) for (const axis of axesOf(word)) add(axis, VERB_WEIGHT);
  }
  for (const word of foldedWords(tool.name)) for (const axis of axesOf(word)) add(axis, NAME_WEIGHT);
  if (tool.name.startsWith("mcp__")) add("rete", NAME_WEIGHT);
  for (const word of new Set(foldedWords(tool.description ?? ""))) for (const axis of axesOf(word)) add(axis, 1);
  const top = Math.max(0, ...score.values());
  if (top === 0) return { estensioni: 1 };
  const kept = [...score.entries()]
    .map(([axis, value]) => [axis, Number((value / top).toFixed(2))] as const)
    .filter(([, value]) => value >= MIN_SHARE)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, MAX_AUTO_AXES);
  return Object.fromEntries(kept.sort((a, b) => a[0].localeCompare(b[0])));
}

export interface ComposedToolSpace {
  readonly space: ToolSpace;
  readonly sources: ReadonlyMap<string, PointSource>;
}

export function composeToolSpace(stored: ToolSpace, catalog?: readonly ToolFacts[]): ComposedToolSpace {
  const defaults: readonly string[] = DEFAULT_AXES;
  const axes = [...defaults, ...stored.axes.filter((axis) => !defaults.includes(axis))];
  const points = new Map<string, ToolPoint>();
  const sources = new Map<string, PointSource>();
  for (const tool of catalog ?? Object.keys(DEFAULT_COORDS).map((name): ToolFacts => ({ name }))) {
    const preset = DEFAULT_COORDS[tool.name];
    points.set(tool.name, { coords: preset ?? autoCoords(tool) });
    sources.set(tool.name, preset ? "default" : "auto");
  }
  for (const [tool, point] of Object.entries(stored.points)) {
    points.set(tool, point);
    sources.set(tool, "project");
  }
  const sorted = [...points.entries()].sort(([a], [b]) => a.localeCompare(b));
  return { space: { version: 1, axes, points: Object.fromEntries(sorted) }, sources };
}
