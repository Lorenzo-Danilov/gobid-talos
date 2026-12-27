import { existsSync, lstatSync, mkdirSync } from "node:fs";
import { MANAGED_SYSTEM_FILE, ManagedPolicyError, managedPolicy, managedPolicyPath } from "../core/managed-policy.js";
import { dirname, join } from "node:path";
import { talosConfigDir } from "../core/env-paths.js";
import { readConfigObject, updateConfigObject } from "../core/config-storage.js";
import { pluginPath } from "../plugins/paths.js";
import { hookId, normalizeHook, type CommandHook, type HookScope } from "./definition.js";
import { recordOrEmpty } from "../core/values.js";

export function hooksPath(env: NodeJS.ProcessEnv, cwd: string, scope: HookScope): string {
  if (scope === "managed") return managedPolicyPath(env) ?? managedPolicy(env).source ?? MANAGED_SYSTEM_FILE;
  if (scope !== "user" && scope !== "project") throw new Error("Scope hook non valido");
  if (scope === "project") return pluginPath(cwd, ".talos/hooks.json");
  const root = talosConfigDir(env), file = join(root, "hooks.json");
  if (existsSync(root) && lstatSync(root).isSymbolicLink() || existsSync(file) && lstatSync(file).isSymbolicLink()) throw new Error("Configurazione hook: collegamento simbolico non consentito");
  return file;
}
function hookEntries(raw: unknown): readonly CommandHook[] {
  if (raw !== undefined && (!raw || typeof raw !== "object" || Array.isArray(raw))) throw new Error("hooks deve essere una mappa di nomi e definizioni");
  const entries = Object.entries(recordOrEmpty(raw));
  if (entries.length > 256) throw new Error("Massimo 256 hook per configurazione");
  return entries.map(([id, value]) => normalizeHook(value, id));
}
export function checkManagedHooks(value: unknown): void { hookEntries(value); }
export function managedHooks(env: NodeJS.ProcessEnv): readonly CommandHook[] {
  const policy = managedPolicy(env);
  try { return hookEntries(policy.hooks); }
  catch (error) { throw new ManagedPolicyError(`Regole aziendali non valide in ${policy.source}: controlla hooks (${(error as Error).message})`); }
}
function assertEditable(scope: HookScope): void {
  if (scope === "managed") throw new Error("Hook aziendale: lo gestisce l'amministratore");
}
export function readHooks(env: NodeJS.ProcessEnv, cwd: string, scope: HookScope): readonly CommandHook[] {
  if (scope === "managed") return managedHooks(env);
  if (scope === "user" && env["TALOS_NO_GLOBAL_CONFIG"] === "1") return [];
  const file = hooksPath(env, cwd, scope);
  if (existsSync(file) && lstatSync(file).size > 2 * 1024 * 1024) throw new Error("Configurazione hook troppo grande");
  return hookEntries(readConfigObject(file)["hooks"]);
}
export function saveHook(env: NodeJS.ProcessEnv, cwd: string, scope: HookScope, value: CommandHook, replace = false): void {
  assertEditable(scope);
  if (scope === "user" && env["TALOS_NO_GLOBAL_CONFIG"] === "1") throw new Error("Configurazione globale disattivata");
  const hook = normalizeHook(value), file = hooksPath(env, cwd, scope);
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  updateConfigObject(file, current => {
    if (current["hooks"] !== undefined && (!current["hooks"] || typeof current["hooks"] !== "object" || Array.isArray(current["hooks"]))) throw new Error("Configurazione hooks non valida: file conservato");
    const hooks = { ...recordOrEmpty(current["hooks"]) };
    if (Object.hasOwn(hooks, hook.id) && !replace) throw new Error("Hook già presente: usa update per modificarlo");
    if (!Object.hasOwn(hooks, hook.id) && replace) throw new Error("Hook non trovato");
    if (!Object.hasOwn(hooks, hook.id) && Object.keys(hooks).length >= 256) throw new Error("Massimo 256 hook per configurazione");
    const next = { ...current, hooks: { ...hooks, [hook.id]: hook } };
    if (JSON.stringify(next).length > 1024 * 1024) throw new Error("Configurazione hook troppo grande");
    return next;
  });
}
export function removeHook(env: NodeJS.ProcessEnv, cwd: string, scope: HookScope, id: string): void {
  assertEditable(scope);
  hookId(id); const file = hooksPath(env, cwd, scope);
  updateConfigObject(file, current => { const hooks = { ...recordOrEmpty(current["hooks"]) }; if (!Object.hasOwn(hooks, id)) throw new Error("Hook non trovato"); delete hooks[id]; return { ...current, hooks }; });
}
