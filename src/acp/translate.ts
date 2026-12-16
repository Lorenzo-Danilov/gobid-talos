import type { TalosPermMode } from "../core/config.js";
import { PERMISSION_MODES } from "../core/permission-policy.js";
import { permModeLabel } from "../tui/perm-mode.js";
import { tr } from "../tui/i18n.js";

export type AcpToolKind = "read" | "edit" | "delete" | "move" | "search" | "execute" | "think" | "fetch" | "other";
export type AcpStopReason = "end_turn" | "max_tokens" | "max_turn_requests" | "refusal" | "cancelled";
export type AcpPlanStatus = "pending" | "in_progress" | "completed";

export interface AcpContentBlock {
  readonly type: string;
  readonly text?: string;
  readonly uri?: string;
  readonly name?: string;
  readonly resource?: { readonly uri?: string; readonly text?: string; readonly mimeType?: string };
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
      else if (uri) parts.push(mentionOf(uri));
    }
  }
  return parts.join("\n\n");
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

export function commandEntries(commands: readonly { readonly name: string; readonly hint: string; readonly description: string }[]): readonly { readonly name: string; readonly description: string; readonly input?: { readonly hint: string } }[] {
  return commands.map((command) => ({
    name: command.name,
    description: command.description,
    ...(command.hint ? { input: { hint: command.hint } } : {}),
  }));
}
