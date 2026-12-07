import { isDeepStrictEqual } from "node:util";
import { hookToolContext } from "./tool-context.js";
import type { HookHost } from "./scoped.js";
import type { ToolContext } from "../core/types.js";

const mandatory = new Set(["permission_rule_ask", "hook_permission_request", "sandbox_escape"]);
export async function confirmWithHooks(host: HookHost | undefined, confirm: ToolContext["confirm"], action: string, detail: string,
  signal: AbortSignal, sessionId?: string, origin?: import("../core/types.js").ConfirmOrigin): Promise<boolean> {
  signal.throwIfAborted();
  const active = hookToolContext.getStore(), call = active?.currentToolCall?.();
  const data = { session_id: sessionId, toolName: call?.name ?? action, ...(call ? { input: call.input } : {}), action, detail };
  const denied = async (reason?: string) => { await host?.emit("lifecycle", { event: "PermissionDenied", data: { ...data, ...(reason ? { reason } : {}) }, signal }); return false; };
  const outcomes = await host?.emit("lifecycle", { event: "PermissionRequest", data, signal }) ?? [];
  if (outcomes.some(outcome => outcome.block || outcome.permissionRequest?.behavior === "deny")) {
    const notification = denied();
    if (outcomes.some(outcome => outcome.permissionRequest?.behavior === "deny" && outcome.permissionRequest.interrupt)) active?.interruptTurn?.();
    return notification;
  }
  signal.throwIfAborted(); active?.revalidatePermissionCall?.();
  const decisions = outcomes.flatMap(outcome => outcome.permissionRequest?.behavior === "allow" ? [outcome.permissionRequest] : []);
  const updates = decisions.flatMap(decision => decision.updatedPermissions ?? []);
  if (updates.length) {
    if (!active?.applyPermissionUpdates) throw new Error("L’host non espone la gestione dei permessi della sessione");
    await active.applyPermissionUpdates(updates, confirm, signal);
  }
  const updatedInput = decisions.filter(decision => decision.updatedInput).at(-1)?.updatedInput;
  if (updatedInput && call && !isDeepStrictEqual(updatedInput, call.input)) {
    if (mandatory.has(action) || !active?.requestPermissionInputUpdate?.(updatedInput)) return denied("Questo tool non può risolvere di nuovo gli argomenti prima degli effetti; usa un hook PreToolUse.");
    return false;
  }
  const allowed = decisions.length > 0 && !mandatory.has(action) || await confirm(action, detail, signal, origin);
  signal.throwIfAborted(); active?.revalidatePermissionCall?.();
  return allowed ? true : denied();
}
