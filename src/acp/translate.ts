import { FORMER_AUTOMATION_FLOW } from "../core/former-names.js";
import { isRecord } from "../core/values.js";
import type { TalosPermMode } from "../core/config.js";
import { PERMISSION_MODES } from "../core/permission-policy.js";
import { permModeLabel } from "../tui/perm-mode.js";
import { tr } from "../tui/i18n.js";
import { effortDescriptions } from "../tui/effort-labels.js";
import type { ModelEffort } from "../providers/model-effort.js";

export type AcpToolKind = "read" | "edit" | "delete" | "move" | "search" | "execute" | "think" | "fetch" | "other";
export type AcpStopReason = "end_turn" | "max_tokens" | "max_turn_requests" | "refusal" | "cancelled";
export type AcpPlanStatus = "pending" | "in_progress" | "completed";

export interface AcpContentBlock {
  readonly type: string;
  readonly text?: string;
  readonly data?: string;
  readonly mimeType?: string;
  readonly uri?: string;
  readonly name?: string;
  readonly resource?: { readonly uri?: string; readonly text?: string; readonly blob?: string; readonly mimeType?: string };
}

export interface AcpSessionMode {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
}

export interface AcpPlanEntry {
  readonly content: string;
  readonly priority: "high" | "medium" | "low";
  readonly status: AcpPlanStatus;
}

export interface AcpToolCallStart {
  readonly toolCallId: string;
  readonly title: string;
  readonly kind: AcpToolKind;
  readonly status: "in_progress";
  readonly rawInput: Readonly<Record<string, unknown>>;
  readonly locations?: readonly { readonly path: string }[];
}

export const ACP_PROTOCOL_VERSION = 1;
export const ACP_TOOL_OUTPUT_MAX = 8000;
const TITLE_DETAIL_MAX = 120;

const KIND_PATTERNS: readonly (readonly [RegExp, AcpToolKind])[] = [
  // A web search is the web's, not a file search: clients show its sources and answer.
  [/^web_search$/i, "fetch"],
  [/^(bash|shell|exec|execute|run_command|terminal|powershell)$/i, "execute"],
  [/(^|_)(read|view|cat|open)(_|$)/i, "read"],
  [/(^|_)(write|edit|patch|apply_patch|replace|create_file|skill_create)(_|$)/i, "edit"],
  [/(^|_)(delete|remove|rm)(_|$)/i, "delete"],
  [/(^|_)(move|rename|mv)(_|$)/i, "move"],
  [/(^|_)(grep|glob|search|find|list|ls|resolve)(_|$)/i, "search"],
  [/(^|_)(fetch|web|http|browse|browser|download)(_|$)/i, "fetch"],
  [/(^|_)(think|reason|plan|todo)(_|$)/i, "think"],
];

const PATH_KEYS = ["path", "file_path", "filePath", "file", "target", "notebook_path"] as const;
const DETAIL_KEYS = ["command", "path", "file_path", "filePath", "pattern", "query", "url", "file", "description"] as const;

export function toolKind(name: string): AcpToolKind {
  for (const [pattern, kind] of KIND_PATTERNS) if (pattern.test(name)) return kind;
  return "other";
}

function oneLine(text: string, max: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max)}...` : flat;
}

export function toolTitle(name: string, input: Readonly<Record<string, unknown>>): string {
  for (const key of DETAIL_KEYS) {
    const value = input[key];
    if (typeof value === "string" && value.trim()) return `${name}: ${oneLine(value, TITLE_DETAIL_MAX)}`;
  }
  return name;
}

export function toolLocations(input: Readonly<Record<string, unknown>>): readonly { readonly path: string }[] {
  const paths = PATH_KEYS.flatMap((key) => {
    const value = input[key];
    return typeof value === "string" && value.trim() ? [value.trim()] : [];
  });
  return [...new Set(paths)].map((path) => ({ path }));
}

export function toolCallStart(call: { readonly id: string; readonly name: string; readonly input: Readonly<Record<string, unknown>> }): AcpToolCallStart {
  const locations = toolLocations(call.input);
  return {
    toolCallId: call.id,
    title: toolTitle(call.name, call.input),
    kind: toolKind(call.name),
    status: "in_progress",
    rawInput: call.input,
    ...(locations.length ? { locations } : {}),
  };
}

export function clipToolOutput(output: string): string {
  return output.length > ACP_TOOL_OUTPUT_MAX ? `${output.slice(0, ACP_TOOL_OUTPUT_MAX)}\n...` : output;
}

export function promptText(blocks: readonly AcpContentBlock[]): string {
  const parts: string[] = [];
  for (const block of blocks) {
    if (block.type === "text" && typeof block.text === "string") parts.push(block.text);
    else if (block.type === "resource_link" && typeof block.uri === "string") parts.push(mentionOf(block.uri));
    else if (block.type === "resource" && block.resource) {
      const uri = block.resource.uri ?? "";
      if (typeof block.resource.text === "string") parts.push(`<context uri="${uri}">\n${block.resource.text}\n</context>`);
      else if (uri && typeof block.resource.blob !== "string") parts.push(mentionOf(uri));
    }
  }
  return parts.join("\n\n");
}

export function promptImages(blocks: readonly AcpContentBlock[]): readonly { readonly data: string; readonly mime: string }[] {
  return blocks.flatMap((block) => {
    if (block.type === "image" && typeof block.data === "string" && block.data && typeof block.mimeType === "string") return [{ data: block.data, mime: block.mimeType }];
    const resource = block.type === "resource" ? block.resource : undefined;
    if (resource && typeof resource.blob === "string" && resource.blob && typeof resource.mimeType === "string" && resource.mimeType.startsWith("image/")) return [{ data: resource.blob, mime: resource.mimeType }];
    return [];
  });
}

export interface AcpPromptAttachment {
  readonly type: "audio" | "document";
  readonly data: string;
  readonly mediaType?: string;
  readonly filename?: string;
}

const MEDIA_TYPE = /^[-\w.+]+\/[-\w.+]+$/;
const AUDIO_ALIASES: Readonly<Record<string, string>> = { "audio/x-wav": "audio/wav", "audio/wave": "audio/wav", "audio/mp3": "audio/mpeg" };

function attachmentName(uri: string | undefined): string | undefined {
  if (!uri) return undefined;
  let path = uri;
  try { path = decodeURIComponent(new URL(uri).pathname); } catch { }
  const name = path.split(/[\\/]/).filter(Boolean).pop();
  return name && name.length <= 255 && !/[\x00-\x1f]/.test(name) ? name : undefined;
}

export function promptAttachments(blocks: readonly AcpContentBlock[]): readonly AcpPromptAttachment[] {
  return blocks.flatMap((block): AcpPromptAttachment[] => {
    if (block.type === "audio" && typeof block.data === "string" && block.data) {
      const mime = typeof block.mimeType === "string" ? AUDIO_ALIASES[block.mimeType] ?? block.mimeType : "audio/wav";
      return [{ type: "audio", data: block.data, ...(MEDIA_TYPE.test(mime) ? { mediaType: mime } : {}) }];
    }
    const resource = block.type === "resource" ? block.resource : undefined;
    if (!resource || typeof resource.blob !== "string" || !resource.blob) return [];
    const mime = typeof resource.mimeType === "string" && MEDIA_TYPE.test(resource.mimeType) ? resource.mimeType : undefined;
    if (mime?.startsWith("image/")) return [];
    const filename = attachmentName(resource.uri);
    return [{ type: mime?.startsWith("audio/") ? "audio" : "document", data: resource.blob, ...(mime ? { mediaType: AUDIO_ALIASES[mime] ?? mime } : {}), ...(filename ? { filename } : {}) }];
  });
}

function mentionOf(uri: string): string {
  if (!uri.startsWith("file://")) return uri;
  try {
    const path = decodeURIComponent(new URL(uri).pathname);
    return `@${/^\/[A-Za-z]:\//.test(path) ? path.slice(1) : path}`;
  } catch {
    return uri;
  }
}

export function stopReasonOf(stopReason: unknown): AcpStopReason {
  if (stopReason === "max_tokens" || stopReason === "length") return "max_tokens";
  if (stopReason === "refusal") return "refusal";
  return "end_turn";
}

export function planStatus(status: string): AcpPlanStatus {
  if (status === "done" || status === "completed" || status === "verified") return "completed";
  if (status === "running" || status === "in_progress" || status === "active" || status === "doing") return "in_progress";
  return "pending";
}

export function planEntries(groups: readonly { readonly title: string; readonly tasks: readonly { readonly title: string; readonly status: string }[] }[]): readonly AcpPlanEntry[] {
  const multiple = groups.length > 1;
  return groups.flatMap((group) => group.tasks.map((task) => ({
    content: multiple ? `${group.title}: ${task.title}` : task.title,
    priority: "medium" as const,
    status: planStatus(task.status),
  })));
}

export function sessionModes(): readonly AcpSessionMode[] {
  return PERMISSION_MODES.map((mode) => ({ id: mode, name: permModeLabel(mode) }));
}

export interface AcpSelectOption {
  readonly id: string;
  readonly name: string;
  readonly category: "model" | "mode" | "thought_level" | "_profile";
  readonly type: "select";
  readonly currentValue: string;
  readonly options: readonly { readonly value: string; readonly name: string; readonly description?: string }[];
}

export interface AcpModelState {
  readonly model: string;
  readonly effort: string;
  readonly efforts: readonly string[];
  readonly models: readonly string[];
}

export const ACP_CONFIG_IDS = Object.freeze({ model: "model", mode: "mode", effort: "effort", profile: "profile" });
export const ACP_PROFILES = Object.freeze(["talos", "dive"] as const);
export type AcpProfile = (typeof ACP_PROFILES)[number];

export const ACP_AUTOMATION_FLOW = "vascend.it/automationFlow";

export function requestedAutomationFlow(meta: unknown): unknown {
  return isRecord(meta) ? meta[ACP_AUTOMATION_FLOW in meta ? ACP_AUTOMATION_FLOW : FORMER_AUTOMATION_FLOW] : undefined;
}

export function isAcpProfile(value: unknown): value is AcpProfile {
  return typeof value === "string" && (ACP_PROFILES as readonly string[]).includes(value);
}

export function configOptions(state: AcpModelState | null, permMode: TalosPermMode, profile: AcpProfile = "talos"): readonly AcpSelectOption[] {
  const options: AcpSelectOption[] = [];
  if (state) {
    const models = state.models.includes(state.model) ? state.models : [state.model, ...state.models];
    options.push({
      id: ACP_CONFIG_IDS.model,
      name: tr("Modello", "Model"),
      category: "model",
      type: "select",
      currentValue: state.model,
      options: models.map((model) => ({ value: model, name: model })),
    });
  }
  options.push({
    id: ACP_CONFIG_IDS.mode,
    name: tr("Modalità", "Mode"),
    category: "mode",
    type: "select",
    currentValue: permMode,
    options: sessionModes().map((mode) => ({ value: mode.id, name: mode.name })),
  });
  // A client chooses it by id (Zeron's model options): Talos Dive guides the user around the PC with Computer Use allowed.
  options.push({
    id: ACP_CONFIG_IDS.profile,
    name: tr("Profilo", "Profile"),
    category: "_profile",
    type: "select",
    currentValue: profile,
    options: [
      { value: "talos", name: "Talos" },
      { value: "dive", name: "Talos Dive", description: tr("Guida a usare il PC, Computer Use già permesso", "PC guide, Computer Use already allowed") },
    ],
  });
  if (state && state.efforts.length > 1) {
    const descriptions = effortDescriptions();
    options.push({
      id: ACP_CONFIG_IDS.effort,
      name: "Effort",
      category: "thought_level",
      type: "select",
      currentValue: state.efforts.includes(state.effort) ? state.effort : "",
      options: state.efforts.map((level) => ({
        value: level,
        name: level || tr("predefinito", "default"),
        ...(descriptions[level as ModelEffort] ? { description: descriptions[level as ModelEffort] } : {}),
      })),
    });
  }
  return options;
}

export function isPermMode(value: unknown): value is TalosPermMode {
  return typeof value === "string" && (PERMISSION_MODES as readonly string[]).includes(value);
}

export function permissionOptions(): readonly { readonly optionId: string; readonly name: string; readonly kind: "allow_once" | "allow_always" | "reject_once" }[] {
  return [
    { optionId: "allow", name: tr("Consenti", "Allow"), kind: "allow_once" },
    { optionId: "allow_edits", name: tr("Consenti e accetta le modifiche", "Allow and accept edits"), kind: "allow_always" },
    { optionId: "reject", name: tr("Nega", "Deny"), kind: "reject_once" },
  ];
}

export function permissionTitle(action: string, detail: string): string {
  const text = detail.trim();
  return text ? `${action}: ${oneLine(text, TITLE_DETAIL_MAX)}` : action;
}

export function commandEntries(commands: readonly { readonly name: string; readonly hint: string; readonly description: string; readonly source?: string }[]): readonly { readonly name: string; readonly description: string; readonly input?: { readonly hint: string } }[] {
  return commands.map((command) => ({
    name: command.source === "skill" ? `$${command.name}` : command.name,
    description: command.description,
    ...(command.hint ? { input: { hint: command.hint } } : {}),
  }));
}

const USER_REQUEST = /<user_request>\s*([\s\S]*?)\s*<\/user_request>/;

export function userRequestOf(text: string): string {
  return USER_REQUEST.exec(text)?.[1] ?? text;
}

export function skillInvocation(text: string, skills: ReadonlySet<string>): string {
  const match = /^\$([A-Za-z][\w.:-]*)(?:\s+([\s\S]*))?$/.exec(userRequestOf(text).trim());
  if (!match || !skills.has(match[1]!)) return text;
  return match[2]?.trim() ? `/${match[1]} ${match[2].trim()}` : `/${match[1]}`;
}

export interface AcpMcpServer {
  readonly name?: unknown;
  readonly type?: unknown;
  readonly command?: unknown;
  readonly args?: unknown;
  readonly env?: unknown;
  readonly url?: unknown;
  readonly headers?: unknown;
}

export type AcpMcpConnection =
  | { readonly type?: "stdio"; readonly command: string; readonly args: readonly string[]; readonly env?: Readonly<Record<string, string>> }
  | { readonly type: "http" | "sse"; readonly url: string; readonly headers?: Readonly<Record<string, string>> };

const MCP_NAME = /^[\w.-]{1,100}$/;

function namedValues(value: unknown): Record<string, string> {
  if (!Array.isArray(value)) return {};
  return Object.fromEntries((value as { name?: unknown; value?: unknown }[]).flatMap((entry) =>
    entry && typeof entry.name === "string" && typeof entry.value === "string" ? [[entry.name, entry.value] as const] : []));
}

function remoteUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return (url.protocol === "http:" || url.protocol === "https:") && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

function validHeaders(headers: Record<string, string>): boolean {
  try {
    new Headers(headers);
    return true;
  } catch {
    return false;
  }
}

export function mcpConnections(servers: unknown): Readonly<Record<string, AcpMcpConnection>> {
  if (!Array.isArray(servers)) return {};
  const result: Record<string, AcpMcpConnection> = {};
  for (const server of servers as AcpMcpServer[]) {
    if (!server || typeof server !== "object") continue;
    if (typeof server.name !== "string" || !MCP_NAME.test(server.name) || ["__proto__", "constructor", "prototype"].includes(server.name)) continue;
    if (server.type === "http" || server.type === "sse") {
      const url = remoteUrl(server.url);
      const headers = namedValues(server.headers);
      if (!url || !validHeaders(headers)) continue;
      result[server.name] = { type: server.type, url, ...(Object.keys(headers).length ? { headers } : {}) };
      continue;
    }
    if (server.type !== undefined && server.type !== "stdio") continue;
    if (typeof server.command !== "string" || !server.command.trim()) continue;
    const args = Array.isArray(server.args) ? server.args.filter((arg): arg is string => typeof arg === "string") : [];
    const env = namedValues(server.env);
    result[server.name] = { command: server.command, args, ...(Object.keys(env).length ? { env } : {}) };
  }
  return result;
}

export function diffContent(call: { readonly name: string; readonly input: Readonly<Record<string, unknown>> }): readonly Readonly<Record<string, unknown>>[] {
  const path = call.input["path"];
  if (typeof path !== "string" || !path) return [];
  if (call.name === "edit_file" && typeof call.input["new_string"] === "string") {
    return [{ type: "diff", path, ...(typeof call.input["old_string"] === "string" ? { oldText: call.input["old_string"] } : {}), newText: call.input["new_string"] }];
  }
  if (call.name === "write_file" && typeof call.input["content"] === "string" && call.input["append"] !== true) {
    return [{ type: "diff", path, newText: call.input["content"] }];
  }
  return [];
}

export function usageOf(ledger: unknown): { readonly used: number; readonly size: number } | null {
  if (!ledger || typeof ledger !== "object") return null;
  const { tokens, window } = ledger as { tokens?: unknown; window?: unknown };
  if (typeof tokens !== "number" || !Number.isFinite(tokens) || tokens < 0) return null;
  return { used: Math.round(tokens), size: typeof window === "number" && Number.isFinite(window) && window > 0 ? Math.round(window) : 0 };
}

export type AcpReplayUpdate = Readonly<Record<string, unknown>>;

export function replayUpdates(entries: readonly Readonly<Record<string, unknown>>[]): readonly AcpReplayUpdate[] {
  const updates: AcpReplayUpdate[] = [];
  let message = 0;
  for (const entry of entries) {
    switch (entry["kind"]) {
      case "user": {
        const text = userRequestOf(String(entry["text"] ?? "")).trim();
        if (!text) break;
        message += 1;
        updates.push({ sessionUpdate: "user_message_chunk", messageId: `replay-${message}`, content: { type: "text", text } });
        break;
      }
      case "assistant": {
        const text = String(entry["text"] ?? "");
        if (!text.trim()) break;
        message += 1;
        updates.push({ sessionUpdate: "agent_message_chunk", messageId: `replay-${message}`, content: { type: "text", text } });
        break;
      }
      case "tool_call": {
        const id = String(entry["id"] ?? "");
        if (!id) break;
        const input = (entry["input"] && typeof entry["input"] === "object" ? entry["input"] : {}) as Record<string, unknown>;
        updates.push({ sessionUpdate: "tool_call", ...toolCallStart({ id, name: String(entry["name"] ?? "tool"), input }), status: "completed" });
        break;
      }
      case "tool_result": {
        const callId = String(entry["callId"] ?? "");
        if (!callId) break;
        updates.push({
          sessionUpdate: "tool_call_update",
          toolCallId: callId,
          status: entry["isError"] ? "failed" : "completed",
          content: [{ type: "content", content: { type: "text", text: clipToolOutput(String(entry["output"] ?? "")) } }],
        });
        break;
      }
    }
  }
  return updates;
}
