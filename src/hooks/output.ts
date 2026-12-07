import type { EventOutcome } from "../extensions/types.js";
import { validateHookOutput } from "./output-validation.js";
import { neutralizeHostMarkers } from "./context-markers.js";

export function hookOutcome(value: unknown, event?: string): EventOutcome | undefined {
  if (event) validateHookOutput(value, event);
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  const raw = value as Record<string, unknown>;
  const specific = raw["hookSpecificOutput"] && typeof raw["hookSpecificOutput"] === "object" ? raw["hookSpecificOutput"] as Record<string, unknown> : {};
  const request = (event === "PermissionRequest" || specific["hookEventName"] === "PermissionRequest") && specific["decision"] && typeof specific["decision"] === "object" ? specific["decision"] as Record<string, unknown> : undefined;
  const actualEvent = event ?? String(specific["hookEventName"]);
  const elicitation = ["Elicitation", "ElicitationResult"].includes(actualEvent);
  const block = !["CwdChanged", "DirectoryAdded"].includes(actualEvent) && (!elicitation && raw["continue"] === false || raw["decision"] === "block" || raw["ok"] === false || specific["permissionDecision"] === "deny" || request?.["behavior"] === "deny");
  const updated = specific["updatedInput"];
  const context = specific["additionalContext"] ?? raw["additionalContext"];
  const title = actualEvent === "SessionStart" ? specific["sessionTitle"] : actualEvent === "UserPromptSubmit" ? raw["sessionTitle"] : undefined;
  const sessionStart = actualEvent === "CwdChanged" ? (Array.isArray(raw.watchPaths ?? specific.watchPaths) ? { watchPaths: (raw.watchPaths ?? specific.watchPaths) as string[] } : undefined) : actualEvent === "SessionStart" ? { ...(typeof specific.reloadSkills === "boolean" ? { reloadSkills: specific.reloadSkills } : {}),
    ...(typeof specific.initialUserMessage === "string" ? { initialUserMessage: specific.initialUserMessage } : {}), ...(Array.isArray(specific.watchPaths) ? { watchPaths: specific.watchPaths as string[] } : {}) } : undefined;
  return { ...(actualEvent === "WorktreeCreate" && typeof specific["worktreePath"] === "string" ? { worktreePath: specific["worktreePath"].trim() } : {}), ...(typeof title === "string" ? { sessionTitle: title.trim().slice(0, 256) } : {}), ...(request ? { permissionRequest: { behavior: request["behavior"] as "allow" | "deny", ...(request["interrupt"] === true ? { interrupt: true } : {}), ...(typeof request["message"] === "string" ? { message: request["message"] } : {}), ...(request["updatedInput"] ? { updatedInput: request["updatedInput"] as Record<string, unknown> } : {}), ...(Array.isArray(request["updatedPermissions"]) ? { updatedPermissions: request["updatedPermissions"] } : {}) } } : {}),
    ...(sessionStart && Object.keys(sessionStart).length ? { sessionStart } : {}),
    ...(Object.hasOwn(specific, "updatedToolOutput") ? { toolOutputRewrite: { value: specific["updatedToolOutput"], mcpOnly: false } } : Object.hasOwn(specific, "updatedMCPToolOutput") ? { toolOutputRewrite: { value: specific["updatedMCPToolOutput"], mcpOnly: true } } : {}),
    ...(actualEvent === "MessageDisplay" && typeof specific["displayContent"] === "string" ? { displayContent: specific["displayContent"] } : {}),
    ...(elicitation && ["accept", "decline", "cancel"].includes(String(specific["action"])) ? { elicitation: { action: specific["action"] as "accept" | "decline" | "cancel", ...(specific["content"] !== undefined ? { content: specific["content"] } : {}) } } : {}),
    ...(block ? { block: true, reason: String(request?.["message"] ?? specific["permissionDecisionReason"] ?? raw["stopReason"] ?? raw["reason"] ?? "Hook: azione bloccata.") } : {}),
    ...(specific["permissionDecision"] === "ask" ? { ask: true, reason: String(specific["permissionDecisionReason"] ?? "L’hook richiede conferma.") } : {}),
    ...(typeof context === "string" ? { systemAppend: neutralizeHostMarkers(context.slice(0, 64000)) } : {}),
    ...(updated && typeof updated === "object" && !Array.isArray(updated) ? { updatedInput: updated as Record<string, unknown>, replaceInput: true } : {}) };
}
