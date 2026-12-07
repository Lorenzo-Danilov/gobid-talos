import type { HookSpec } from "./spec.js";
import type { EventOutcome } from "../extensions/types.js";
import { neutralizeHostMarkers } from "./context-markers.js";

const finishEvents = new Set(["Stop", "SubagentStop", "TaskCompleted", "TeammateIdle"]);
const blockingEvents = new Set(["PreToolUse", "UserPromptSubmit", "UserPromptExpansion", "Stop", "SubagentStop", "TeammateIdle", "TaskCreated", "TaskCompleted", "ConfigChange", "PostToolBatch", "PreCompact", "PreModelSwitch", "Elicitation", "ElicitationResult", "PreSkillShellCommand"]);
export function hookFailureBlocks(hook: HookSpec): boolean {
  if (["WorktreeCreate", "WorktreeRemove"].includes(hook.event)) return true;
  if (hook.async || hook.asyncRewake || finishEvents.has(hook.event)) return false;
  if (hook.event === "PreModelSwitch") return true;
  if (hook.onFailure === "continue") return false;
  if (hook.onFailure === "block") return blockingEvents.has(hook.event) || hook.event === "PermissionRequest";
  return ["PreToolUse", "UserPromptSubmit", "UserPromptExpansion", "PermissionRequest", "TaskCreated"].includes(hook.event);
}
export function hookExitTwo(hook: HookSpec, stderr: string, stdout: string): EventOutcome | undefined {
  if (["WorktreeCreate", "WorktreeRemove"].includes(hook.event)) return { block: true, reason: stderr.trim() || "Hook worktree fallito: risorse conservate." };
  if (hook.asyncRewake) return { block: true, reason: stderr.trim() || "Hook in background: intervento richiesto." };
  if (hook.async) return;
  if (finishEvents.has(hook.event) && !stdout.trim() && /no such file or directory|cannot find (?:the )?(?:file|path)|file not found/i.test(stderr)) return;
  const reason = stderr.trim() || "Azione bloccata dall’hook.";
  if (blockingEvents.has(hook.event)) return { block: true, reason };
  if (["PostToolUse", "PostToolUseFailure"].includes(hook.event)) return { systemAppend: neutralizeHostMarkers(reason) };
  return;
}
