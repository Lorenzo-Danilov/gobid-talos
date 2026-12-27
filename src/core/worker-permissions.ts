import type { TalosBypassLevel, TalosPermMode } from "./config.js";
import { protectedEditDetail } from "./protected-files.js";
import { bypassAccepts } from "./permission-policy.js";
import type { ToolContext } from "./types.js";
import type { PermissionDecision } from "./permission-review.js";
import { hookToolContext } from "../hooks/tool-context.js";
import { judgeWithMods } from "./mod-native-events.js";

const edits = new Set(["write_file", "edit_file", "skill_create"]);
const mandatory = new Set(["permission_rule_ask", "hook_permission_request", "sandbox_escape"]);
const planCommand = /^(?:pwd|git status(?: --short)?|git diff(?: --stat)?|git log -\d+)$/;
export function workerConfirmation(input: {
  mode(): TalosPermMode;
  bypassLevel?(): TalosBypassLevel | undefined;
  parent: ToolContext["confirm"];
  signal: AbortSignal;
  label: string;
  review?(action: string, detail: string, signal: AbortSignal): Promise<PermissionDecision>;
  denyInsteadOfPrompting?(): boolean;
}): ToolContext["confirm"] {
  const confirm: ToolContext["confirm"] = async (action, detail, requestSignal, origin) => {
    const signal = requestSignal ? AbortSignal.any([input.signal, requestSignal]) : input.signal;
    if (signal.aborted) return false;
    const mode = input.mode();
    if (mode === "dontAsk") return false;
    if (mode === "plan") return action === "bash" && planCommand.test(detail.trim());
    const mustAsk = mandatory.has(action);
    if (mode === "bypassPermissions" && bypassAccepts(input.bypassLevel?.(), action)) return true;
    if (!mustAsk && mode === "acceptEdits" && edits.has(action) && !protectedEditDetail(detail)) return true;
    if (!mustAsk && mode === "auto" && input.review) {
      const caller = hookToolContext.getStore();
      const decision = await judgeWithMods(caller?.tools?.middleware, caller?.currentToolCall?.(), signal, () => input.review!(action, detail, signal));
      if (signal.aborted) return false;
      if (input.mode() !== mode) return confirm(action, detail, signal);
      if (decision.decision === "allow") return true;
      if (decision.decision === "deny") return false;
    }
    if (input.denyInsteadOfPrompting?.()) return false;
    const approved = await input.parent("permission_rule_ask", `[Sub agent ${input.label}] ${action}\n${detail}`, signal,
      origin ?? { agent: input.label, action });
    if (signal.aborted) return false;
    return input.mode() !== mode ? confirm(action, detail, signal, origin) : approved;
  };
  return confirm;
}
