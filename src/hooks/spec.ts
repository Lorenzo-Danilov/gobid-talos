export const HOOK_EVENTS = ["SessionStart", "SessionEnd", "UserPromptSubmit", "PreToolUse", "PostToolUse", "PostToolUseFailure",
  "PermissionRequest", "PermissionDenied", "Notification", "Stop", "StopFailure", "SubagentStart", "SubagentStop", "PreCompact", "PostCompact", "PostToolBatch", "FileChanged", "ConfigChange", "PreModelSwitch", "PostModelSwitch", "InstructionsLoaded", "TaskCreated", "TaskCompleted", "Setup", "Elicitation", "ElicitationResult", "UserPromptExpansion", "TeammateIdle", "MessageDisplay", "CwdChanged", "DirectoryAdded", "WorktreeCreate", "WorktreeRemove", "Interrupt", "PreSkillShellCommand"] as const;
export type HookEvent = typeof HOOK_EVENTS[number];
export interface HookSpec {
  readonly event: string; readonly matcher: string; readonly command: string; readonly args?: readonly string[]; readonly timeout: number;
  readonly type?: "command" | "http" | "prompt" | "agent" | "mcp_tool";
  readonly server?: string; readonly tool?: string; readonly input?: Record<string, unknown>;
  readonly prompt?: string; readonly model?: string; readonly url?: string; readonly headers?: Readonly<Record<string, string>>;
  readonly async?: boolean; readonly shell?: "bash" | "powershell";
  readonly onFailure?: "block" | "continue"; readonly if?: string; readonly once?: boolean; readonly asyncRewake?: boolean;
}

export function normalizeHookSpec(raw: Record<string, unknown>, event = raw["event"]): HookSpec {
  if (!HOOK_EVENTS.includes(event as HookEvent)) throw new Error("Evento hook non supportato");
  if (["WorktreeCreate", "WorktreeRemove"].includes(String(event)) && (raw["async"] === true || raw["asyncRewake"] === true)) throw new Error("Gli hook worktree devono terminare prima di proseguire");
  const type = raw["type"] ?? "command", timeout = raw["timeout"] ?? (type === "agent" ? 60 : event === "MessageDisplay" ? 10 : 30);
  if (!["command", "http", "prompt", "agent", "mcp_tool"].includes(String(type))) throw new Error("Tipo hook non supportato");
  if (type === "mcp_tool" && (typeof raw["server"] !== "string" || !/^[\w.:-]{1,200}$/.test(raw["server"]) || typeof raw["tool"] !== "string" || !/^[\w.-]{1,100}$/.test(raw["tool"]) || raw["input"] !== undefined && (!raw["input"] || typeof raw["input"] !== "object" || Array.isArray(raw["input"]) || JSON.stringify(raw["input"]).length > 64000))) throw new Error("Configurazione hook MCP non valida");
  if (typeof timeout !== "number" || !Number.isFinite(timeout) || timeout < 1 || timeout > 120) throw new Error("Timeout hook: da 1 a 120 secondi");
  const matcher = raw["matcher"] === "*" ? "" : raw["matcher"] ?? "";
  if (typeof matcher !== "string" || matcher.length > 1000) throw new Error("Matcher hook non valido");
  if (matcher) new RegExp(matcher);
  const command = raw["command"] ?? "";
  if (typeof command !== "string" || command.length > 16000 || command.includes("\0") || type === "command" && !command.trim()) throw new Error("Comando hook mancante o non valido");
  const args = raw["args"] === null ? undefined : raw["args"];
  if (args !== undefined && (!Array.isArray(args) || args.length > 100 || args.some(arg => typeof arg !== "string" || arg.length > 16000 || arg.includes("\0")))) throw new Error("args hook non validi");
  if (raw["onFailure"] !== undefined && !["block", "continue"].includes(String(raw["onFailure"]))) throw new Error("onFailure deve essere block o continue");
  if (raw["async"] !== undefined && typeof raw["async"] !== "boolean") throw new Error("async deve essere booleano");
  for (const field of ["once", "asyncRewake"]) if (raw[field] !== undefined && typeof raw[field] !== "boolean") throw new Error(`${field} deve essere booleano`);
  if (raw["if"] !== undefined && (typeof raw["if"] !== "string" || !/^[A-Za-z_][\w:.-]*(?:\([^\r\n]*\))?$/.test(raw["if"]))) throw new Error("Condizione if non valida");
  if (raw["asyncRewake"] === true && (type !== "command" || ["PreToolUse", "UserPromptSubmit", "UserPromptExpansion", "PermissionRequest", "Stop", "TaskCreated", "TaskCompleted", "Elicitation", "ElicitationResult", "TeammateIdle", "PreSkillShellCommand"].includes(String(event)))) throw new Error("asyncRewake richiede un comando su un evento osservativo");
  if (raw["async"] === true && ["PreToolUse", "UserPromptSubmit", "UserPromptExpansion", "PermissionRequest", "Stop", "TaskCreated", "TaskCompleted", "Elicitation", "ElicitationResult", "TeammateIdle", "PreSkillShellCommand"].includes(String(event))) throw new Error("Un hook di controllo deve essere sincrono");
  if (raw["shell"] !== undefined && !["bash", "powershell"].includes(String(raw["shell"]))) throw new Error("Shell hook non supportata");
  if (type === "prompt" || type === "agent") {
    if (typeof raw["prompt"] !== "string" || !raw["prompt"].trim() || raw["prompt"].length > 16000) throw new Error("Prompt hook mancante o troppo lungo");
    if (raw["model"] !== undefined && (typeof raw["model"] !== "string" || !raw["model"].trim())) throw new Error("Modello hook non valido");
  }
  if (type === "http") {
    const url = new URL(String(raw["url"]));
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) throw new Error("URL hook HTTP non valido");
    if (raw["headers"] !== undefined && (!raw["headers"] || typeof raw["headers"] !== "object" || Array.isArray(raw["headers"]) || Object.values(raw["headers"]).some(value => typeof value !== "string"))) throw new Error("Header hook non validi");
  }
  return { event: String(event), matcher, command, timeout, type: type as HookSpec["type"],
    ...(args !== undefined ? { args: args as string[] } : {}), ...(raw["async"] === true ? { async: true } : {}),
    ...(raw["onFailure"] ? { onFailure: raw["onFailure"] as "block" | "continue" } : {}),
    ...(raw["if"] ? { if: String(raw["if"]) } : {}), ...(raw["once"] === true ? { once: true } : {}), ...(raw["asyncRewake"] === true ? { asyncRewake: true } : {}),
    ...(type === "mcp_tool" ? { server: String(raw["server"]), tool: String(raw["tool"]), input: raw["input"] as Record<string, unknown> ?? {} } : {}),
    ...(raw["shell"] ? { shell: raw["shell"] as HookSpec["shell"] } : {}),
    ...(type === "http" ? { url: String(raw["url"]), headers: raw["headers"] as Record<string, string> | undefined } : {}),
    ...(type === "prompt" || type === "agent" ? { prompt: String(raw["prompt"]), model: raw["model"] as string | undefined } : {}) };
}
