import { matchesSkillGrant } from "../skills/skill-permissions.js";

export function matchesHookCondition(condition: string | undefined, event: string, tool: string, input: Record<string, unknown>): boolean {
  if (!condition) return true;
  if (!["PreToolUse", "PostToolUse", "PostToolUseFailure", "PermissionRequest", "PermissionDenied"].includes(event)) return false;
  if (tool === "bash" && /[;&|`]|\$/.test(String(input["command"] ?? ""))) return /^Bash(?:\(|$)/.test(condition);
  const detail = tool === "bash" ? String(input["command"] ?? "").replace(/^(?:\s*[A-Za-z_][\w]*=(?:"[^"]*"|'[^']*'|[^\s]+)\s+)+/, "")
    : String(input["path"] ?? input["file_path"] ?? input["url"] ?? "");
  return matchesSkillGrant([condition], tool, detail);
}
