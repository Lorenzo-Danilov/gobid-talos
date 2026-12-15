import { existsSync, lstatSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { talosConfigDir } from "../core/env-paths.js";
import { readConfigObject, updateConfigObject } from "../core/config-storage.js";
import { PERMISSION_MODES } from "../core/permission-policy.js";
import { resolveWorkspaceRoots } from "../core/workspace-roots.js";
import type { TalosPermMode } from "../core/config.js";
import type { ToolContext } from "../core/types.js";

export interface PermissionState { readonly mode: TalosPermMode; readonly roots: readonly string[] }
type Destination = "session" | "user" | "project" | "local";
interface Operation { type: "setMode" | "addDirectories" | "removeDirectories"; destination: Destination; mode?: TalosPermMode; directories?: readonly string[] }
const aliases: Readonly<Record<string, Destination>> = { session: "session", user: "user", userSettings: "user", project: "project", projectSettings: "project", local: "local", localSettings: "local" };
function parseOperations(values: readonly unknown[], cwd: string): readonly Operation[] {
  if (values.length > 100) throw new Error("Troppe modifiche dei permessi");
  return values.map(value => {
    const raw = value as Record<string, unknown>;
    if (!raw || typeof raw !== "object" || Array.isArray(raw) || !Object.hasOwn(aliases, String(raw.destination)) || !["setMode", "addDirectories", "removeDirectories"].includes(String(raw.type))) throw new Error("Aggiornamento stato permessi non valido");
    const destination = aliases[String(raw.destination)]!;
    if (raw.type === "setMode") {
      for (const key of Object.keys(raw)) if (!["type", "destination", "mode"].includes(key)) throw new Error("Campo setMode non supportato: " + key);
      const mode = raw.mode === "default" ? "normal" : raw.mode;
      if (!PERMISSION_MODES.includes(mode as TalosPermMode)) throw new Error("Modalità dei permessi non valida");
      return { type: "setMode", destination, mode: mode as TalosPermMode };
    }
    for (const key of Object.keys(raw)) if (!["type", "destination", "directories"].includes(key)) throw new Error("Campo directory permessi non supportato: " + key);
    if (!Array.isArray(raw.directories) || raw.directories.length > 32 || raw.directories.some(path => typeof path !== "string" || !path.trim() || /[\x00-\x1f\x7f]/.test(path))) throw new Error("Directory dei permessi non valide");
    const directories = raw.type === "addDirectories" ? resolveWorkspaceRoots({ cwd, explicit: raw.directories as string[], env: {} }) : raw.directories.map(path => resolve(cwd, String(path)));
    return { type: raw.type as Operation["type"], destination, directories };
  });
}
const fileFor = (env: NodeJS.ProcessEnv, cwd: string, destination: Destination) => destination === "session" ? undefined : destination === "user"
  ? join(talosConfigDir(env), "runtime-permissions.json") : join(cwd, ".talos", destination === "local" ? "runtime-permissions.local.json" : "runtime-permissions.json");
function safe(file: string): void {
  for (let path = file; ; path = dirname(path)) { if (existsSync(path) && lstatSync(path).isSymbolicLink()) throw new Error("Symlink nelle impostazioni runtime dei permessi"); if (path === dirname(path)) return; }
}
export function loadPermissionState(env: NodeJS.ProcessEnv, cwd: string, trusted: boolean): Partial<PermissionState> {
  let mode: TalosPermMode | undefined; let roots: readonly string[] = [];
  for (const destination of ["user", ...(trusted ? ["project", "local"] : [])] as Destination[]) {
    if (destination === "user" && env["TALOS_NO_GLOBAL_CONFIG"] === "1") continue;
    const file = fileFor(env, cwd, destination)!; safe(file); const raw = readConfigObject(file);
    if (destination === "user") {
      const settingsFile = join(talosConfigDir(env), "config.json"); safe(settingsFile);
      const saved = readConfigObject(settingsFile).permMode;
      if (PERMISSION_MODES.includes(saved as TalosPermMode)) mode = saved as TalosPermMode;
    }
    if (destination !== "user" && raw.mode !== undefined) { if (!PERMISSION_MODES.includes(raw.mode as TalosPermMode)) throw new Error("Modalità runtime salvata non valida"); mode = raw.mode as TalosPermMode; }
    if (raw.directories !== undefined) {
      if (!Array.isArray(raw.directories) || raw.directories.some(value => typeof value !== "string")) throw new Error("Directory runtime salvate non valide");
      roots = resolveWorkspaceRoots({ cwd, explicit: [...roots, ...raw.directories as string[]], env: {} });
    }
  }
  return { ...(mode ? { mode } : {}), ...(roots.length ? { roots } : {}) };
}
export function validatePermissionStateUpdates(values: readonly unknown[], cwd: string): void { parseOperations(values, cwd); }
export async function applyPermissionStateUpdates(opts: { values: readonly unknown[]; env: NodeJS.ProcessEnv; cwd: string; trusted: boolean;
  get(): PermissionState; commit(next: PermissionState): Promise<void>; confirm: ToolContext["confirm"]; signal: AbortSignal; guard?: ToolContext["guardToolCall"] }): Promise<void> {
  const check = () => { opts.signal.throwIfAborted(); opts.guard?.({ type: "tool_call", name: "permissions_manage", input: { action: "hook_update" }, id: "permission-state" }); };
  check(); const changes = parseOperations(opts.values, opts.cwd), before = opts.get(); let next = before;
  const files = new Map<string, { before: Record<string, unknown>; after: Record<string, unknown> }>();
  for (const change of changes) {
    if (["project", "local"].includes(change.destination) && !opts.trusted) throw new Error("Progetto non fidato: modifica permessi rifiutata");
    if (change.destination === "user" && opts.env["TALOS_NO_GLOBAL_CONFIG"] === "1") throw new Error("Configurazione globale disattivata");
    next = change.type === "setMode" ? { ...next, mode: change.mode! } : { ...next, roots: change.type === "addDirectories" ? resolveWorkspaceRoots({ cwd: opts.cwd, explicit: [...next.roots, ...change.directories!], env: {} }) : next.roots.filter(path => !change.directories!.includes(path)) };
    const file = change.destination === "user" && change.type === "setMode" ? join(talosConfigDir(opts.env), "config.json") : fileFor(opts.env, opts.cwd, change.destination);
    if (file) {
      safe(file); let plan = files.get(file); if (!plan) { const raw = readConfigObject(file); plan = { before: raw, after: { ...raw } }; files.set(file, plan); }
      if (change.type === "setMode") plan.after[change.destination === "user" ? "permMode" : "mode"] = change.mode;
      else { const stored = plan.after.directories ?? []; if (!Array.isArray(stored) || stored.some(path => typeof path !== "string")) throw new Error("Directory runtime salvate non valide");
        plan.after.directories = change.type === "addDirectories" ? [...new Set([...stored, ...change.directories!])] : stored.filter(path => !change.directories!.includes(path)); }
    }
  }
  if (!changes.length) return;
  if (!await opts.confirm("permission_rule_ask", "L’hook propone modalità e directory:\n" + JSON.stringify(changes, null, 2), opts.signal)) throw new Error("Stato permessi non autorizzato");
  check();
  const actual = opts.get(); if (actual.mode !== before.mode || JSON.stringify(actual.roots) !== JSON.stringify(before.roots)) throw new Error("Stato permessi cambiato durante la conferma");
  parseOperations(opts.values, opts.cwd);
  if (JSON.stringify(parseOperations(opts.values, opts.cwd)) !== JSON.stringify(changes)) throw new Error("Directory cambiate durante la conferma");
  for (const [file, plan] of files) { safe(file); if (JSON.stringify(readConfigObject(file)) !== JSON.stringify(plan.before)) throw new Error("Impostazioni runtime cambiate durante la conferma"); }
  const written: string[] = [];
  try {
    for (const [file, plan] of files) { check(); safe(file); mkdirSync(dirname(file), { recursive: true, mode: 0o700 }); updateConfigObject(file, current => { if (JSON.stringify(current) !== JSON.stringify(plan.before)) throw new Error("Impostazioni runtime cambiate"); return plan.after; }); written.push(file); }
    check(); await opts.commit(next);
  } catch (error) {
    const recovery: string[] = [];
    for (const file of written.reverse()) {
      const plan = files.get(file)!;
      try { safe(file); updateConfigObject(file, current => { if (JSON.stringify(current) !== JSON.stringify(plan.after)) throw new Error("Aggiornamento concorrente conservato"); return plan.before; }); }
      catch { recovery.push(file); }
    }
    if (recovery.length) throw new Error(`Aggiornamento runtime fallito: ${String(error)}. Verifica manuale dei file conservati: ${recovery.join(", ")}`);
    throw error;
  }
}
