import type { TalosBypassLevel, TalosPermMode } from "./config.js";
import type { ToolCallPart } from "./types.js";
import { homedir } from "node:os";
import { guardDestructiveCommand } from "./destructive-guard.js";

export const PERMISSION_MODES: readonly TalosPermMode[] = ["normal", "acceptEdits", "plan", "auto", "dontAsk", "bypassPermissions"];
export function bypassAccepts(level: TalosBypassLevel | undefined, action: string): boolean {
  if (action === "permission_rule_ask" || action === "sandbox_escape" || action === "mcp_events_subscribe") return false;
  if (action === "hook_permission_request") return level === "risk";
  return true;
}
const PLAN_READS = new Set(["tool_check", "settings_read", "file_stat", "process_monitor", "resolve", "read_file", "list_dir", "grep", "glob", "recall", "tool_search", "skill_search", "skill_load", "extensions_list", "extensions_inspect", "plugins_list", "mcp_list", "hooks_list", "output_page", "terminal_read", "web_fetch", "web_search", "ask_user", "vault_list"]);

export function guardPermissionMode(mode: TalosPermMode, call: ToolCallPart): void {
  guardDestructiveCommand(call, process.env["HOME"] || homedir());
  if (mode !== "plan") return;
  if (call.name === "web_fetch" && !["GET", "HEAD", "OPTIONS"].includes(String(call.input.method ?? "GET").toUpperCase())) throw new Error("Plan: richiesta HTTP con effetti non consentita");
  if (PLAN_READS.has(call.name)) return;
  if (call.name === "execute" && call.input.mode === "call") return;
  if (call.name === "tool_invoke") return;
  if (["bash", "terminal_open"].includes(call.name) && /^\s*(?:pwd|git status(?: --short)?|git diff(?: --stat)?|git log -\d+)\s*$/.test(String(call.input.command ?? ""))) return;
  throw new Error("Plan: questa azione non e' di sola lettura. Cambia modalita' prima di eseguirla.");
}
