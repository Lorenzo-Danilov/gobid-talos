import { readFileSync } from "node:fs";
import { managedPolicyFiles } from "./managed-policy.js";
import { flowPermissionRules, normalizePermissionRules, permissionDecision, type RuleDecision } from "./permission-rules.js";
import type { ToolCallPart, ToolContext } from "./types.js";
import { registryRules } from "./registry-policy.js";

export function managedConnectorDecision(ctx: ToolContext, call: ToolCallPart): RuleDecision {
  if (!ctx.tools?.get(call.name)?.connector) return "none";
  const env = ctx.env ?? process.env, rules = registryRules(env, normalizePermissionRules);
  const registry = rules ? permissionDecision(rules, call, ctx.cwd, env) : "none", file = fileConnectorDecision(ctx, call);
  const decisions = [registry, file, ...flowConnectorDecisions(ctx, call, env)];
  return (["deny", "ask", "allow"] as const).find(decision => decisions.includes(decision)) ?? "none";
}
function flowConnectorDecisions(ctx: ToolContext, call: ToolCallPart, env: NodeJS.ProcessEnv): readonly RuleDecision[] {
  try { return flowPermissionRules(env).map(({ rules }) => permissionDecision(rules, call, ctx.cwd, env)); } catch { return ["deny"]; }
}
function fileConnectorDecision(ctx: ToolContext, call: ToolCallPart): RuleDecision {
  const connector = ctx.tools?.get(call.name)?.connector;
  if (!connector) return "none";
  const env = ctx.env ?? process.env;
  try {
    const own = connector.managedPermissions?.(), files = new Set([...(own ? [own] : []), ...managedPolicyFiles(env)]);
    const decisions = [...files].map(path => ruleFileDecision(path, call, ctx.cwd, env));
    return (["deny", "ask", "allow"] as const).find(decision => decisions.includes(decision)) ?? "none";
  } catch { return "deny"; }
}
function ruleFileDecision(path: string, call: ToolCallPart, cwd: string, env: NodeJS.ProcessEnv): RuleDecision {
  try {
    const text = readFileSync(path, "utf8");
    if (text.length > 2 * 1024 * 1024) return "deny";
    const raw = JSON.parse(text) as Record<string, unknown>;
    return permissionDecision(normalizePermissionRules(raw.permissions ?? raw), call, cwd, env);
  } catch { return "deny"; }
}
export function toolRuleDecision(ctx: ToolContext, call: ToolCallPart): RuleDecision {
  const native = ctx.permissionDecision?.(call) ?? "none", managed = managedConnectorDecision(ctx, call);
  if (native === "deny" || managed === "deny") return "deny";
  if (native === "ask" || managed === "ask") return "ask";
  return native;
}
export async function authorizeConnector(ctx: ToolContext, call: ToolCallPart): Promise<void> {
  if (ctx.ensureConnectorPermission) return ctx.ensureConnectorPermission(call);
  ctx.signal.throwIfAborted();
  const decision = managedConnectorDecision(ctx, call);
  if (decision === "deny") throw new Error("Connector negato dalla policy gestita");
  if (decision === "ask" && !await ctx.confirm("permission_rule_ask", `${call.name}\n${JSON.stringify(call.input)}`, ctx.signal)) throw new Error("Connector: conferma gestita negata");
  ctx.signal.throwIfAborted();
  if (managedConnectorDecision(ctx, call) === "deny") throw new Error("Connector: policy gestita aggiornata");
}
