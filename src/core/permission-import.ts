import { existsSync, lstatSync, mkdirSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { homeDirFromEnv, talosConfigDir } from "./env-paths.js";
import { normalizePermissionRules, schemaReference, type PermissionRules } from "./permission-rules.js";
import { updateConfigObject } from "./config-storage.js";
import { splitSecretRules } from "./permission-secrets.js";
export type PermissionScope = "user" | "project" | "local";
export interface PermissionImport { readonly source: string; readonly destination: string; readonly scope: PermissionScope; readonly digest: string; readonly rules: PermissionRules; readonly warnings: readonly string[] }
export function previewPermissionImport(env: NodeJS.ProcessEnv, cwd: string, scope: PermissionScope, file?: string): PermissionImport {
  if (!["user", "project", "local"].includes(scope)) throw new Error("Scope import permessi non valido; managed è amministrativo e di sola lettura");
  const source = file ? resolve(cwd, file) : scope === "user" ? join(homeDirFromEnv(env), ".claude/settings.json") : join(cwd, ".claude", scope === "local" ? "settings.local.json" : "settings.json");
  for (let parent = source; ; parent = dirname(parent)) {
    if (existsSync(parent) && lstatSync(parent).isSymbolicLink()) throw new Error("Symlink nelle impostazioni da importare non supportato");
    if (dirname(parent) === parent) break;
  }
  const stat = lstatSync(source); if (!stat.isFile() || stat.size > 1024 * 1024) throw new Error("Impostazioni da importare non valide o oltre 1 MiB");
  const text = readFileSync(source, "utf8"), config = JSON.parse(text) as Record<string, unknown>;
  if (!config || typeof config !== "object" || Array.isArray(config) || !Object.hasOwn(config, "permissions")) throw new Error("Blocco permissions Claude mancante");
  const raw = config["permissions"];
  const rules = normalizePermissionRules(raw), warnings = Object.keys(raw as object).filter(key => !["allow", "ask", "deny"].includes(key)).map(key => `permissions.${key}: non importato; nessuna modifica implicita alla modalità o alle radici`);
  return { source, destination: scope === "user" ? join(talosConfigDir(env), "permissions.json") : join(cwd, ".talos", scope === "local" ? "permissions.local.json" : "permissions.json"), scope, rules, warnings,
    digest: createHash("sha256").update(text).digest("hex") };
}
export function applyPermissionImport(env: NodeJS.ProcessEnv, cwd: string, plan: PermissionImport): PermissionRules {
  const fresh = previewPermissionImport(env, cwd, plan.scope, plan.source);
  if (fresh.digest !== plan.digest || fresh.destination !== plan.destination) throw new Error("Impostazioni cambiate durante la conferma: riesamina l’importazione");
  mkdirSync(dirname(fresh.destination), { recursive: true, mode: 0o700 });
  let merged!: PermissionRules;
  const { saved } = splitSecretRules(fresh.rules, env);
  updateConfigObject(fresh.destination, current => {
    const previous = normalizePermissionRules(current);
    merged = normalizePermissionRules(Object.fromEntries((["deny", "ask", "allow"] as const).map(kind => [kind, [...new Set([...previous[kind], ...saved[kind]])]])));
    return { ...schemaReference(current), ...merged };
  });
  return merged;
}
