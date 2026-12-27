import { switchedOn } from "./values.js";
import { sha256Hex } from "./sha256.js";
import { workerConfirmation } from "./worker-permissions.js";
import { join } from "node:path";
import type { AgentOptions } from "./agent-frontmatter.js";
import type { PiConfig, TalosPermMode } from "./config.js";
import { talosConfigDir } from "./env-paths.js";
import { guardPermissionMode } from "./permission-policy.js";
import { permittedMode } from "./managed-policy.js";
import { McpRuntime } from "../mcp/runtime.js";
import { workerMcpWorkspace } from "./worker-mcp.js";
import type { McpConnectionConfig } from "../mcp/config.js";
import type { ToolRegistry } from "../tools/registry.js";
import type { Skill } from "../skills/skills.js";
import { prepareSkill } from "../skills/skill-runtime.js";
import { skillPackageNote } from "../skills/skill-packages.js";
import type { ToolContext } from "./types.js";

export async function prepareAgentRuntime(options: AgentOptions, name: string, config: PiConfig, tools: ToolRegistry,
  skills: readonly Skill[], ctx: ToolContext, authorization: { warn?(message: string): void; parentMode?(): TalosPermMode; inheritedMcp?: Readonly<Record<string, McpConnectionConfig>>; review?: Parameters<typeof workerConfirmation>[0]["review"] } = {}): Promise<{ config: PiConfig; tools: ToolRegistry; confirm: ToolContext["confirm"]; guard: (call: import("./types.js").ToolCallPart) => void; setPermissionMode(mode: TalosPermMode): void; updateRoots(roots: readonly string[], signal: AbortSignal): Promise<void>; mcpInstructions(): readonly import("../mcp/server-instructions.js").McpServerInstructions[]; prompts(): readonly import("../mcp/prompt-commands.js").McpPromptCommand[] | undefined; close(): void }> {
  ctx.signal.throwIfAborted();
  const sanitized = name.replace(/[^a-zA-Z0-9_-]/g, "-");
  const safe = sanitized === name ? name : sanitized + "-" + sha256Hex(name).slice(0, 8);
  const memoryDir = options.memory ? options.memory === "user" ? join(talosConfigDir(ctx.env ?? process.env), "agent-memory", safe) : join(config.cwd, ".talos", options.memory === "local" ? "agent-memory-local" : "agent-memory", safe) : config.memoryDir;
  let permissionMode: TalosPermMode | undefined = options.permissionMode;
  const mode = (): TalosPermMode => { const parent = authorization.parentMode?.() ?? config.permMode; return parent === "plan" ? "plan" : permittedMode(ctx.env ?? process.env, permissionMode ?? parent); };
  const effectiveMode = mode(), confirm = workerConfirmation({ mode, bypassLevel: () => config.bypassLevel, parent: ctx.confirm, signal: ctx.signal, label: name, review: authorization.review,
    denyInsteadOfPrompting: () => switchedOn((ctx.env ?? process.env)["TALOS_SUBAGENT_DENY_INSTEAD_OF_PROMPT"]) });
  let system = options.omitClaudeMd ? config.system.replace(/\[PROJECT_INSTRUCTIONS\][\s\S]*?\[\/PROJECT_INSTRUCTIONS\]/g, "") : config.system;
  const skillContext: ToolContext = { ...ctx, tools, confirm, guardToolCall: call => { ctx.guardToolCall?.(call); guardPermissionMode(mode(), call); } };
  for (const name of [...new Set(options.skills ?? [])].slice(0, 32)) {
    const skill = skills.find(skill => skill.name === name);
    if (!skill || skill.disableModelInvocation) { authorization.warn?.(`Skill ${name}: preload omesso perché non disponibile per il modello.`); continue; }
    system += "\n\n" + await prepareSkill(skill, "", skillContext, "assigned");
  }
  if (options.forkedSkill) system += await skillPackageNote(options.forkedSkill, skillContext, true);
  const result = { ...config, system, ...(options.omitClaudeMd?{contextSources:{memoryFiles:[],agents:config.contextSources?.agents??[]}}:{}), memoryDir, permMode: effectiveMode,
    ...(options.autoCompactWindow ? { compaction: { ...config.compaction, autoCompactTokens: Math.min(options.autoCompactWindow, config.compaction.autoCompactTokens ?? Infinity) } } : {}) };
  let mcp: McpRuntime | undefined;
  if (options.mcpServers) {
    const names = Object.keys(options.mcpServers);
    for (const id of tools.names()) if (id.startsWith("mcp__") && !names.some(name => id.startsWith(`mcp__${name}__`))) tools.remove(id);
    const inline = Object.fromEntries(Object.entries(options.mcpServers).filter((entry): entry is [string, NonNullable<typeof entry[1]>] => entry[1] !== null));
    if (Object.keys(inline).length) {
      for (const id of tools.names()) if (Object.keys(inline).some(name => id.startsWith(`mcp__${name}__`))) tools.remove(id);
      mcp = new McpRuntime(tools, ctx.env ?? process.env, config.cwd, () => inline, false);
      try { await mcp.setRoots(ctx.fsRoots ?? [], ctx.signal); await mcp.reload(ctx.signal); ctx.signal.throwIfAborted(); } catch (error) { mcp.close(); throw error; }
      if (mcp.errors.size || mcp.authRequired.size) { const reason = [...mcp.errors.values(), ...mcp.authRequired.values()].join("; "); mcp.close(); throw new Error(`MCP del sub agent non disponibile: ${reason}`); }
    }
    for (const name of names) if (!tools.names().some(id => id.startsWith(`mcp__${name}__`)) && options.mcpServers[name] === null) { mcp?.close(); throw new Error(`Server MCP del sub agent non disponibile: ${name}`); }
  }
  const workspace = workerMcpWorkspace({ tools, cwd: config.cwd, env: ctx.env ?? process.env, signal: ctx.signal,
    roots: ctx.fsRoots ?? [], owned: mcp, configurations: { ...authorization.inheritedMcp, ...mcp?.configurations() } });
  const abort = () => workspace.close(); ctx.signal.addEventListener("abort", abort, { once: true });
  if (ctx.signal.aborted) { abort(); ctx.signal.throwIfAborted(); }
  return { get config() { return { ...result, permMode: mode() }; }, tools, confirm, guard: call => { ctx.guardToolCall?.(call); guardPermissionMode(mode(), call); },
    setPermissionMode: next => { ctx.signal.throwIfAborted(); permissionMode = next; },
    updateRoots: (roots, signal) => workspace.update(roots, signal),
    prompts: () => mcp?.prompts(),
    mcpInstructions: () => mcp?.instructions() ?? [],
    close: () => { ctx.signal.removeEventListener("abort", abort); workspace.close(); } };
}
