import { existsSync, lstatSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { talosConfigDir } from "../core/env-paths.js";
import { readConfigObject, updateConfigObject } from "../core/config-storage.js";
import { normalizePermissionRules, sessionPermissionRules, setSessionPermissionRules, permissionDecision, loadPermissionRules, type PermissionRules } from "../core/permission-rules.js";
import type { ToolContext } from "../core/types.js";
import { validatePermissionStateUpdates } from "./permission-state.js";
import { ruleHasSecret } from "../core/permission-secrets.js";

type Destination = "session" | "user" | "project" | "local";
interface Update { readonly destination: Destination; readonly type: "addRules" | "replaceRules" | "removeRules"; readonly behavior: "allow" | "deny" | "ask"; readonly rules: readonly string[] }
function updates(values: readonly unknown[]): readonly Update[] {
  if (values.length > 100) throw new Error("Troppe modifiche dei permessi");
  return values.map(value => {
    const raw = value as Record<string, unknown>, destinations: Record<string, Destination> = { session: "session", user: "user", userSettings: "user", project: "project", projectSettings: "project", local: "local", localSettings: "local" };
    if (!raw || typeof raw !== "object" || Array.isArray(raw) || !Object.hasOwn(destinations, String(raw["destination"])) || !["addRules", "replaceRules", "removeRules"].includes(String(raw["type"])) || !["allow", "deny", "ask"].includes(String(raw["behavior"])) || !Array.isArray(raw["rules"]) || raw["rules"].length > 256) throw new Error("Aggiornamento permessi non supportato o non valido: usa addRules/replaceRules/removeRules e una destinazione esplicita");
    for (const key of Object.keys(raw)) if (!["type", "destination", "behavior", "rules"].includes(key)) throw new Error("Campo aggiornamento permessi non supportato: " + key);
    const behavior = raw["behavior"] as Update["behavior"];
    const rules = raw["rules"].map((value: unknown) => {
      const rule = value as Record<string, unknown>;
      if (!rule || typeof rule !== "object" || Array.isArray(rule) || typeof rule["toolName"] !== "string" || rule["ruleContent"] !== undefined && typeof rule["ruleContent"] !== "string") throw new Error("Regola suggerita non valida");
      for (const field of Object.keys(rule)) if (!["toolName", "ruleContent"].includes(field)) throw new Error("Campo della regola non supportato: " + field);
      return rule["toolName"] + (rule["ruleContent"] === undefined ? "" : "(" + rule["ruleContent"] + ")");
    });
    normalizePermissionRules({ [behavior]: rules });
    return { destination: destinations[String(raw["destination"])]!, type: raw["type"] as Update["type"], behavior, rules };
  });
}
function apply(previous: PermissionRules, operations: readonly Update[]): PermissionRules {
  let next = previous;
  for (const operation of operations) {
    const before = next[operation.behavior], rules = operation.type === "replaceRules" ? operation.rules : operation.type === "addRules" ? [...new Set([...before, ...operation.rules])] : before.filter(rule => !operation.rules.includes(rule));
    next = normalizePermissionRules({ ...next, [operation.behavior]: rules });
  }
  return next;
}
function keepSecretsInSession(operations: readonly Update[], env: NodeJS.ProcessEnv): readonly Update[] {
  return operations.flatMap(operation => {
    const secret = operation.destination === "session" || operation.type === "removeRules" ? [] : operation.rules.filter(rule => ruleHasSecret(rule, env));
    return secret.length ? [{ ...operation, rules: operation.rules.filter(rule => !secret.includes(rule)) }, { ...operation, destination: "session" as const, type: "addRules" as const, rules: secret }] : [operation];
  });
}
function safeAncestors(file: string): void {
  for (let path = file; ; path = dirname(path)) { if (existsSync(path) && lstatSync(path).isSymbolicLink()) throw new Error("Symlink nelle impostazioni dei permessi"); if (dirname(path) === path) return; }
}
export async function applyHookPermissionUpdates(options: { env: NodeJS.ProcessEnv; cwd: string; trusted: boolean; session: object; values: readonly unknown[]; confirm: ToolContext["confirm"]; signal: AbortSignal; guard?: ToolContext["guardToolCall"]; applyState?: (values: readonly unknown[]) => Promise<void> }): Promise<void> {
  const state = options.values.filter(value => value && typeof value === "object" && ["setMode", "addDirectories", "removeDirectories"].includes(String((value as Record<string, unknown>).type)));
  if (state.length) { validatePermissionStateUpdates(state, options.cwd); if (!options.applyState) throw new Error("L’host non supporta aggiornamenti di modalità e directory"); }
  const revalidate = () => {
    options.signal.throwIfAborted();
    const call = { type: "tool_call" as const, id: "hook-permission-update", name: "permissions_manage", input: { action: "hook_update" } };
    options.guard?.(call);
    if (permissionDecision(loadPermissionRules(options.env, options.cwd, options.trusted, options.session), call, options.cwd, options.env) === "deny") throw new Error("Modifica permessi negata dalla policy");
  };
  revalidate();
  const requested = updates(options.values.filter(value => !state.includes(value))), operations = keepSecretsInSession(requested, options.env), grouped = new Map<Destination, Update[]>();
  for (const operation of operations) grouped.set(operation.destination, [...grouped.get(operation.destination) ?? [], operation]);
  const plans = [...grouped].map(([destination, changes]) => {
    if (["project", "local"].includes(destination) && !options.trusted) throw new Error("Impostazioni del progetto non fidate: aggiornamento permessi rifiutato");
    if (destination === "user" && options.env["TALOS_NO_GLOBAL_CONFIG"] === "1") throw new Error("Impostazioni globali disattivate");
    const file = destination === "session" ? undefined : destination === "user" ? join(talosConfigDir(options.env), "permissions.json") : join(options.cwd, ".talos", destination === "local" ? "permissions.local.json" : "permissions.json");
    if (file) safeAncestors(file);
    const current = file ? readConfigObject(file) : undefined;
    const previous = current ? normalizePermissionRules(current["permissions"] ?? current) : sessionPermissionRules(options.session);
    return { destination, changes, file, previous, next: apply(previous, changes) };
  }).filter(plan => JSON.stringify(plan.previous) !== JSON.stringify(plan.next));
  if (!plans.length) { if (state.length) await options.applyState!(state); return; }
  options.signal.throwIfAborted();
  if (!await options.confirm("permission_rule_ask", "L’hook propone modifiche ai permessi:\n" + JSON.stringify(operations, null, 2) + (operations.length > requested.length ? "\nLe regole con un segreto valgono solo in questa sessione e non vengono salvate." : ""), options.signal)) throw new Error("Modifica dei permessi non autorizzata");
  options.signal.throwIfAborted();
  for (const plan of plans.filter(plan => plan.file)) {
    revalidate();
    const file = plan.file!; safeAncestors(file); mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    updateConfigObject(file, current => {
      options.signal.throwIfAborted(); safeAncestors(file);
      const previous = normalizePermissionRules(current["permissions"] ?? current);
      if (JSON.stringify(previous) !== JSON.stringify(plan.previous)) throw new Error("Regole cambiate durante la conferma: riesamina le modifiche");
      return Object.hasOwn(current, "permissions") ? { ...current, permissions: plan.next } : { ...current, ...plan.next };
    });
  }
  const memory = plans.find(plan => plan.destination === "session");
  if (memory) {
    revalidate();
    if (JSON.stringify(sessionPermissionRules(options.session)) !== JSON.stringify(memory.previous)) throw new Error("Permessi della sessione cambiati durante la conferma");
    setSessionPermissionRules(options.session, memory.next);
  }
  if (state.length) await options.applyState!(state);
}
