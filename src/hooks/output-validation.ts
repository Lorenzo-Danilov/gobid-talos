import { isRecord } from "../core/values.js";
const isBoundedText = (value: unknown): boolean => typeof value === "string" && value.length <= 64000;

export function validateHookOutput(value: unknown, event: string): asserts value is Record<string, unknown> {
  if (!isRecord(value)) throw new Error("Output hook: richiesto un oggetto JSON");
  for (const field of ["continue", "suppressOutput", "ok"]) if (value[field] !== undefined && typeof value[field] !== "boolean") throw new Error("Campo hook non valido: " + field);
  for (const field of ["reason", "stopReason", "additionalContext", "systemMessage"]) if (value[field] !== undefined && !isBoundedText(value[field])) throw new Error("Campo hook non valido: " + field);
  if (value["sessionTitle"] !== undefined && (event !== "UserPromptSubmit" || !isBoundedText(value["sessionTitle"]) || !String(value["sessionTitle"]).trim() || /[\x00-\x1f\x7f]/.test(String(value["sessionTitle"])))) throw new Error("sessionTitle non valido per questo evento");
  if (value.watchPaths !== undefined && (event !== "CwdChanged" || !Array.isArray(value.watchPaths) || value.watchPaths.length > 64 || value.watchPaths.some(path => !isBoundedText(path) || /[\x00-\x1f\x7f]/.test(String(path))))) throw new Error("watchPaths non valido per questo evento");
  const raw = value["hookSpecificOutput"]; if (raw === undefined) return;
  if (!isRecord(raw)) throw new Error("hookSpecificOutput deve essere un oggetto");
  if (raw["hookEventName"] !== undefined && raw["hookEventName"] !== event) throw new Error("Output hook destinato a un evento diverso: " + String(raw["hookEventName"]));
  const allowed = new Set(["hookEventName", "additionalContext"]);
  const fields: Record<string, readonly string[]> = {
    SessionStart: ["sessionTitle", "reloadSkills", "initialUserMessage", "watchPaths"], CwdChanged: ["watchPaths"], WorktreeCreate: ["worktreePath"],
    PreToolUse: ["permissionDecision", "permissionDecisionReason", "updatedInput"],
    PermissionRequest: ["decision"], Elicitation: ["action", "content"], ElicitationResult: ["action", "content"], MessageDisplay: ["displayContent"],
    PostToolUse: ["updatedToolOutput", "updatedMCPToolOutput"],
  };
  for (const field of fields[event] ?? []) allowed.add(field);
  if (raw["reloadSkills"] !== undefined && typeof raw["reloadSkills"] !== "boolean") throw new Error("reloadSkills non valido");
  if (raw["initialUserMessage"] !== undefined && !isBoundedText(raw["initialUserMessage"])) throw new Error("initialUserMessage non valido");
  if (raw["watchPaths"] !== undefined && (!Array.isArray(raw["watchPaths"]) || raw["watchPaths"].length > 64 || raw["watchPaths"].some(value => !isBoundedText(value) || /[\x00-\x1f\x7f]/.test(String(value))))) throw new Error("watchPaths non valido");
  if (raw["worktreePath"] !== undefined && (!isBoundedText(raw["worktreePath"]) || !String(raw["worktreePath"]).trim() || /[\x00-\x1f\x7f]/.test(String(raw["worktreePath"])))) throw new Error("Percorso worktree hook non valido");
  for (const field of Object.keys(raw)) if (!allowed.has(field)) throw new Error(`Output ${event}: campo non supportato ${field}`);
  if (raw["sessionTitle"] !== undefined && (!isBoundedText(raw["sessionTitle"]) || !String(raw["sessionTitle"]).trim() || /[\x00-\x1f\x7f]/.test(String(raw["sessionTitle"])))) throw new Error("sessionTitle non valido");
  for (const field of ["additionalContext", "permissionDecisionReason", "displayContent"]) if (raw[field] !== undefined && !isBoundedText(raw[field])) throw new Error("Campo hook non valido: " + field);
  if (raw["permissionDecision"] !== undefined && !["allow", "deny", "ask"].includes(String(raw["permissionDecision"]))) throw new Error("permissionDecision non valida");
  if (raw["updatedInput"] !== undefined && !isRecord(raw["updatedInput"])) throw new Error("updatedInput deve essere un oggetto");
  if (raw["action"] !== undefined && !["accept", "decline", "cancel"].includes(String(raw["action"]))) throw new Error("Azione elicitation non valida");
  if (raw["decision"] !== undefined) {
    if (!isRecord(raw["decision"]) || !["allow", "deny"].includes(String(raw["decision"]["behavior"]))) throw new Error("Decisione PermissionRequest non valida");
    if (raw["decision"]["message"] !== undefined && !isBoundedText(raw["decision"]["message"])) throw new Error("Messaggio PermissionRequest non valido");
    for (const field of Object.keys(raw["decision"])) if (!["behavior", "message", "updatedInput", "updatedPermissions", "interrupt"].includes(field)) throw new Error("Campo PermissionRequest non supportato: " + field);
    if (raw["decision"]["updatedInput"] !== undefined && !isRecord(raw["decision"]["updatedInput"])) throw new Error("updatedInput PermissionRequest non valido");
    if (raw["decision"]["updatedPermissions"] !== undefined && (!Array.isArray(raw["decision"]["updatedPermissions"]) || raw["decision"]["updatedPermissions"].length > 100)) throw new Error("updatedPermissions non valide");
    if (raw["decision"]["interrupt"] !== undefined && typeof raw["decision"]["interrupt"] !== "boolean") throw new Error("interrupt PermissionRequest non valido");
    if (raw["decision"]["behavior"] === "deny" && (raw["decision"]["updatedInput"] !== undefined || raw["decision"]["updatedPermissions"] !== undefined)) throw new Error("Una decisione deny non può aggiornare input o permessi");
    if (raw["decision"]["behavior"] === "allow" && (raw["decision"]["message"] !== undefined || raw["decision"]["interrupt"] !== undefined)) throw new Error("message e interrupt appartengono alla decisione deny");
  }
}
