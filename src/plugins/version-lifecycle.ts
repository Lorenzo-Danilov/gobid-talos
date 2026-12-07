import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join, relative } from "node:path";
import { randomUUID } from "node:crypto";
import { talosConfigDir } from "../core/env-paths.js";
import { readConfigObject, updateConfigObject } from "../core/config-storage.js";
import { withLockSync } from "../gobidgroup/file-lock.js";
import { object, pluginPath } from "./paths.js";
import { pluginDigest } from "./files.js";
import { pinnedPluginVersions } from "./version-pins.js";
const root = (env: NodeJS.ProcessEnv) => join(talosConfigDir(env), "plugins");
const index = (env: NodeJS.ProcessEnv) => join(talosConfigDir(env), "plugin-version-cache.json");
const leaseFile = (env: NodeJS.ProcessEnv) => join(talosConfigDir(env), "plugin-version-leases.json");
export function withPluginCacheLock<T>(env: NodeJS.ProcessEnv, work: () => T): T {
  mkdirSync(talosConfigDir(env), { recursive: true, mode: 0o700 });
  return withLockSync(join(talosConfigDir(env), "plugin-cache-operation"), work, { staleMs: 300000, timeoutMs: 5000 });
}
export function rememberPluginVersion(env: NodeJS.ProcessEnv, path: string): void {
  const key = relative(root(env), path).replace(/\\/g, "/"); pluginPath(root(env), key);
  if (!/^\.versions\/[a-z0-9_-]+\/[a-zA-Z0-9-]+$/.test(key)) throw new Error("Percorso versione cache non valido");
  const digest = pluginDigest(path);
  updateConfigObject(index(env), current => ({ ...current, versions: { ...object(current["versions"]), [key]: { digest, at: Date.now() } } }));
}
function processIdentity(pid: number): string | undefined {
  if (process.platform !== "linux") return;
  try { const stat = readFileSync(`/proc/${pid}/stat`, "utf8"); return stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19]; } catch { return; }
}
function liveLease(row: Record<string, unknown>): boolean {
  const pid = Number(row["pid"]); if (!Number.isInteger(pid) || pid <= 0) throw new Error("Lease plugin non valido: cache conservata");
  try { process.kill(pid, 0); } catch (error) { if ((error as NodeJS.ErrnoException).code === "ESRCH") return false; return true; }
  return !row["processIdentity"] || process.platform !== "linux" || row["processIdentity"] === processIdentity(pid);
}
export function retainPluginVersions(env: NodeJS.ProcessEnv, paths: readonly string[]): () => void {
  if (!paths.length) return () => {};
  const id = randomUUID();
  withPluginCacheLock(env, () => {
    const versions = [...new Set(paths.map(path => { const key = relative(root(env), path).replace(/\\/g, "/"); const actual = pluginPath(root(env), key); if (!existsSync(actual)) throw new Error("Versione plugin rimossa durante il caricamento"); return key; }))];
    updateConfigObject(leaseFile(env), current => ({ ...current, [id]: { pid: process.pid, processIdentity: processIdentity(process.pid), versions, at: Date.now() } }));
  });
  let released = false;
  return () => { if (released) return; released = true; withPluginCacheLock(env, () => updateConfigObject(leaseFile(env), current => { const next = { ...current }; delete next[id]; return next; })); };
}
export interface PluginCacheReport { readonly candidates: readonly string[]; readonly removed: readonly string[]; readonly protected: readonly string[]; readonly modified: readonly string[]; readonly staleLeases: number }
export function collectPluginVersions(env: NodeJS.ProcessEnv, remove = false): PluginCacheReport {
  return withPluginCacheLock(env, () => {
    const protectedPaths = new Set<string>(), leases = readConfigObject(leaseFile(env)); let staleLeases = 0;
    const live: Record<string, unknown> = {};
    for (const [id, value] of Object.entries(leases)) {
      const row = object(value); if (!liveLease(row)) { staleLeases++; continue; }
      live[id] = row;
      if (!Array.isArray(row["versions"]) || row["versions"].some(path => typeof path !== "string")) throw new Error("Percorsi lease plugin non validi");
      for (const path of row["versions"] as string[]) { pluginPath(root(env), path); protectedPaths.add(path); }
    }
    for (const [name, value] of Object.entries(object(readConfigObject(join(talosConfigDir(env), "plugins.json"))["plugins"]))) {
      const row = object(value); protectedPaths.add(typeof row["root"] === "string" ? row["root"] : name);
    }
    for (const pin of pinnedPluginVersions(env)) protectedPaths.add(`.versions/${pin.name}/${pin.digest}`);
    const metadata = readConfigObject(index(env)), versions = { ...object(metadata["versions"]) }, candidates: string[] = [], removed: string[] = [], modified: string[] = [];
    for (const [key, value] of Object.entries(versions)) {
      if (protectedPaths.has(key)) continue;
      if (!/^\.versions\/[a-z0-9_-]+\/[a-zA-Z0-9-]+$/.test(key)) throw new Error("Indice cache non valido");
      const path = pluginPath(root(env), key);
      if (!existsSync(path)) { if (remove) delete versions[key]; continue; }
      if (object(value)["digest"] !== pluginDigest(path)) { modified.push(key); continue; }
      candidates.push(key);
      if (remove) { rmSync(path, { recursive: true }); delete versions[key]; removed.push(key); }
    }
    if (remove) { updateConfigObject(index(env), current => ({ ...current, versions })); updateConfigObject(leaseFile(env), () => live); }
    return { candidates, removed, protected: [...protectedPaths], modified, staleLeases };
  });
}

export function pluginVersionInUse(env: NodeJS.ProcessEnv, name: string): boolean {
  return Object.values(readConfigObject(leaseFile(env))).some(value => {
    const row = object(value); if (!liveLease(row)) return false;
    if (!Array.isArray(row["versions"])) throw new Error("Lease plugin non valido");
    return row["versions"].some(path => path === name || typeof path === "string" && path.startsWith(`.versions/${name}/`));
  });
}
