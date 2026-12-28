import type { TalosBypassLevel, TalosPermMode } from "../core/config.js";
import type { ConfirmOrigin } from "../core/types.js";
import type { PermissionDecision } from "../core/permission-review.js";
import { PERMISSION_MODES, bypassAccepts } from "../core/permission-policy.js";
import { autoApproves } from "../tui/perm-mode.js";

export type RpcPermAnswer = boolean | TalosPermMode;

export type RpcPermAsk = (action: string, detail: string, signal?: AbortSignal, origin?: ConfirmOrigin) => Promise<RpcPermAnswer>;

export interface RpcPermModeHost {
  get(): TalosPermMode;
  set(mode: TalosPermMode): void;
  bypassLevel(): TalosBypassLevel | undefined;
  review?(action: string, detail: string, signal: AbortSignal, goal: string): Promise<PermissionDecision | null>;
}

const PLAN_BASH = /^(?:pwd|git status(?: --short)?|git diff(?: --stat)?|git log -\d+)$/;
const HOOK_ASKS: ReadonlySet<string> = new Set(["hook_permission_request", "sandbox_escape", "permission_rule_ask"]);
const MAX_MODE_SWITCHES = 3;

export function parsePermMode(value: unknown): TalosPermMode | null {
  return typeof value === "string" && (PERMISSION_MODES as readonly string[]).includes(value) ? value as TalosPermMode : null;
}

export function modeAwareConfirm(
  host: RpcPermModeHost,
  ask: RpcPermAsk,
  notify: (text: string, level: "warn" | "error") => void,
  goal: () => string = () => "",
): (action: string, detail: string, signal?: AbortSignal, origin?: ConfirmOrigin) => Promise<boolean> {
  const confirm = async (action: string, detail: string, signal: AbortSignal | undefined, origin: ConfirmOrigin | undefined, switches: number): Promise<boolean> => {
    if (signal?.aborted) return false;
    const mode = host.get();
    const hookAsks = HOOK_ASKS.has(action);
    if (mode === "bypassPermissions" && bypassAccepts(host.bypassLevel(), action)) return true;
    if (!hookAsks && autoApproves(mode, action, detail)) return true;
    if (mode === "dontAsk") return false;
    if (mode === "plan") return action === "bash" && PLAN_BASH.test(detail.trim());
    if (!hookAsks && mode === "auto" && host.review) {
      const decision = await host.review(action, detail, signal ?? new AbortController().signal, goal());
      if (signal?.aborted) return false;
      if (host.get() !== mode) return switches < MAX_MODE_SWITCHES ? confirm(action, detail, signal, origin, switches + 1) : false;
      if (decision?.decision === "allow") return true;
      if (decision) notify(`Auto: ${decision.reason}`, decision.decision === "deny" ? "error" : "warn");
      if (decision?.decision === "deny") return false;
    }
    const answer = await ask(action, detail, signal, origin);
    if (typeof answer === "string") {
      host.set(answer);
      return switches < MAX_MODE_SWITCHES ? confirm(action, detail, signal, origin, switches + 1) : false;
    }
    const now = host.get();
    if (now === "plan" || now === "dontAsk") return false;
    return answer === true;
  };
  return (action, detail, signal, origin) => confirm(action, detail, signal, origin, 0);
}
