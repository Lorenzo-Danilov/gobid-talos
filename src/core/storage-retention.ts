import { randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { talosConfigDir } from "./env-paths.js";
import { withLockSync } from "../gobidgroup/file-lock.js";
import { LEGACY_CATEGORY_DIRS } from "./session-layout.js";

const DAY = 86_400_000;
const PROJECT = /^[a-zA-Z0-9._-]+-[a-f0-9]{24}$/;
const INTERVAL = 3_600_000;
export const DEFAULT_CLEANUP_PERIOD_DAYS = 30;
const CATEGORY_DIRS = new Set<string>([...LEGACY_CATEGORY_DIRS, "usage", "queues", "team-handoffs"]);
const PROJECT_METADATA = new Set([".legacy-import.json", ".context-frames.jsonl", "session-index.json", ".session-summaries.json"]);

export interface RetentionPolicy { readonly days: number; readonly maxBytes: number }
export interface RetentionReport {
  readonly beforeBytes: number;
  readonly afterBytes: number;
  readonly removedGroups: number;
  readonly removedFiles: number;
  readonly protectedBytes: number;
  readonly overBudget: boolean;
}
interface StoredFile { readonly path: string; readonly size: number; readonly mtimeMs: number }
interface Group { readonly store: string; readonly owner: string; readonly files: StoredFile[]; bytes: number; updated: number }
interface Lease { readonly pid: number; readonly store: string; readonly owners: readonly string[] }

function value(raw: string | undefined, fallback: number): number {
  const n = raw?.trim() ? Number(raw) : NaN;
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function configuredCleanupDays(env: NodeJS.ProcessEnv): number | undefined {
  if (env.TALOS_NO_GLOBAL_CONFIG === "1") return undefined;
  try {
    const path = join(talosConfigDir(env), "config.json");
    if (!existsSync(path) || lstatSync(path).size > 1_048_576) return undefined;
    const raw = (JSON.parse(readFileSync(path, "utf8")) as { cleanupPeriodDays?: unknown }).cleanupPeriodDays;
    return typeof raw === "number" && Number.isFinite(raw) && raw >= 0 ? raw : undefined;
  } catch { return undefined; }
}

export function storageRetentionPolicy(env: NodeJS.ProcessEnv): RetentionPolicy {
  return { days: value(env.TALOS_RETENTION_DAYS, configuredCleanupDays(env) ?? DEFAULT_CLEANUP_PERIOD_DAYS),
    maxBytes: value(env.TALOS_STORAGE_MAX_MB, 2_048) * 1_048_576 };
}

function paths(env: NodeJS.ProcessEnv, cwd = process.cwd()) {
  const base = resolve(cwd, talosConfigDir(env));
  return { projects: join(base, "projects"), leases: join(base, "storage-leases"), state: join(base, "storage-retention.json") };
}

function contained(root: string, path: string): boolean {
  const rel = relative(root, path);
  return Boolean(rel) && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

function regularDirectory(path: string): boolean {
  try { const stat = lstatSync(path); return stat.isDirectory() && !stat.isSymbolicLink(); } catch { return false; }
}

function managedStore(store: string, projects: string): boolean {
  const rel = relative(projects, resolve(store)).split(sep);
  return rel.length === 2 && PROJECT.test(rel[0]!) && rel[1] === "sessions"
    && regularDirectory(projects) && regularDirectory(dirname(store)) && regularDirectory(store);
}

function ownerOf(name: string): string { return name.split(".")[0] || name; }

function scanProjects(projects: string, exclude?: ReadonlySet<string>): Group[] {
  const groups = new Map<string, Group>();
  if (!regularDirectory(projects)) return [];
  for (const project of readdirSync(projects)) {
    if (exclude?.has(project)) continue;
    const store = join(projects, project, "sessions");
    if (!managedStore(store, projects)) continue;
    const walk = (dir: string, owner?: string): void => {
      for (const name of readdirSync(dir)) {
        if (name.startsWith(".") || name.endsWith(".lock") || (dir === store && name === "user-profile.json")) continue;
        const path = join(dir, name);
        const stat = lstatSync(path);
        if (stat.isSymbolicLink()) continue;
        const category = dir === store && stat.isDirectory() && CATEGORY_DIRS.has(name);
        const groupOwner = owner ?? (category ? undefined : ownerOf(name));
        if (stat.isDirectory()) { walk(path, groupOwner); continue; }
        if (!stat.isFile() || !groupOwner) continue;
        const key = `${store}\n${groupOwner}`;
        const group = groups.get(key) ?? { store, owner: groupOwner, files: [], bytes: 0, updated: 0 };
        group.files.push({ path, size: stat.size, mtimeMs: stat.mtimeMs });
        group.bytes += stat.size;
        group.updated = Math.max(group.updated, stat.mtimeMs);
        groups.set(key, group);
      }
    };
    walk(store);
  }
  return [...groups.values()];
}

function readLeases(directory: string, dryRun = false): Lease[] {
  if (!regularDirectory(directory)) return [];
  const leases: Lease[] = [];
  for (const name of readdirSync(directory)) {
    if (!/^[a-f0-9-]{36}\.json$/.test(name)) continue;
    const path = join(directory, name);
    try {
      const stat = lstatSync(path);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 16_384) continue;
      const row = JSON.parse(readFileSync(path, "utf8")) as Lease;
      if (!Number.isInteger(row.pid) || row.pid <= 0 || typeof row.store !== "string"
        || !Array.isArray(row.owners) || row.owners.some(owner => typeof owner !== "string")) continue;
      try { process.kill(row.pid, 0); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ESRCH") { leases.push(row); continue; }
        if (!dryRun) unlinkSync(path);
        continue;
      }
      leases.push(row);
    } catch { }
  }
  return leases;
}

function isProtected(group: Group, leases: readonly Lease[]): boolean {
  const key = (path: string) => {
    let canonical = resolve(path);
    try { canonical = realpathSync.native(canonical); } catch { }
    return process.platform === "win32" ? canonical.toLowerCase() : canonical;
  };
  return leases.some(lease => key(lease.store) === key(group.store) && lease.owners.some(id =>
    group.owner === ownerOf(id) || group.owner.startsWith(`kw-${ownerOf(id)}`)));
}

function removeGroup(group: Group, projects: string): { bytes: number; files: number } {
  for (const file of group.files) {
    const stat = lstatSync(file.path);
    if (!contained(projects, file.path) || !contained(realpathSync(group.store), realpathSync(file.path))
      || stat.isSymbolicLink() || !stat.isFile() || stat.size !== file.size || stat.mtimeMs !== file.mtimeMs) return { bytes: 0, files: 0 };
  }
  let bytes = 0, files = 0;
  for (const file of group.files) {
    try { unlinkSync(file.path); } catch { break; }
    bytes += file.size;
    files++;
    for (let dir = dirname(file.path); contained(group.store, dir); dir = dirname(dir)) {
      try { rmdirSync(dir); } catch { break; }
    }
  }
  return { bytes, files };
}

export function projectActivity(projects: string): Map<string, number> {
  const out = new Map<string, number>();
  if (!regularDirectory(projects)) return out;
  for (const project of readdirSync(projects)) {
    try {
      const dir = join(projects, project);
      let at = lstatSync(dir).mtimeMs;
      try { at = Math.max(at, lstatSync(join(dir, "sessions")).mtimeMs); } catch { }
      out.set(project, at);
    } catch { }
  }
  return out;
}

export function removeEmptyProjects(projects: string, options: {
  readonly dryRun?: boolean; readonly now?: number; readonly leases?: readonly { readonly store: string }[];
  readonly activity?: ReadonlyMap<string, number>;
} = {}): string[] {
  const dryRun = options.dryRun === true;
  const now = options.now ?? Date.now();
  const removed: string[] = [];
  if (!regularDirectory(projects)) return removed;
  const leased = new Set((options.leases ?? []).map(lease => resolve(lease.store)));
  for (const project of readdirSync(projects)) {
    const dir = join(projects, project);
    if (!PROJECT.test(project) || !regularDirectory(dir)) continue;
    try {
      const sessions = join(dir, "sessions");
      if (leased.has(resolve(sessions))) continue;
      const active = options.activity?.get(project)
        ?? Math.max(lstatSync(dir).mtimeMs, regularDirectory(sessions) ? lstatSync(sessions).mtimeMs : 0);
      if (now - active < DAY) continue;
      if (regularDirectory(sessions)) {
        const names = readdirSync(sessions);
        if (names.some(name => !PROJECT_METADATA.has(name))) continue;
        if (!dryRun) {
          for (const name of names) {
            const meta = join(sessions, name);
            if (lstatSync(meta).isFile()) unlinkSync(meta);
          }
          rmdirSync(sessions);
        }
      }
      const rest = readdirSync(dir).filter(name => dryRun ? name !== "sessions" : true);
      if (rest.length) continue;
      if (!dryRun) rmdirSync(dir);
      removed.push(project);
    } catch { }
  }
  return removed;
}

export function cleanSessionStorage(env: NodeJS.ProcessEnv, options: {
  readonly now?: number; readonly dryRun?: boolean; readonly force?: boolean; readonly cwd?: string;
  readonly excludeProjects?: ReadonlySet<string>;
} = {}): RetentionReport | null {
  if (env.TALOS_STORAGE_CLEANUP === "0") return null;
  const path = paths(env, options.cwd);
  if (!regularDirectory(path.projects)) return null;
  const now = options.now ?? Date.now();
  const policy = storageRetentionPolicy(env);
  const locked = <T>(fn: () => T): T => options.dryRun ? fn() : withLockSync(path.state, fn, { timeoutMs: 5_000, staleMs: 300_000 });
  return locked(() => {
    if (existsSync(path.state) && lstatSync(path.state).isSymbolicLink()) return null;
    if (!options.force && !options.dryRun && existsSync(path.state)) {
      try { if (now - JSON.parse(readFileSync(path.state, "utf8")).at < INTERVAL) return null; } catch { }
    }
    const activity = projectActivity(path.projects);
    const groups = scanProjects(path.projects, options.excludeProjects).sort((a, b) => a.updated - b.updated);
    const leases = readLeases(path.leases, options.dryRun);
    const beforeBytes = groups.reduce((sum, group) => sum + group.bytes, 0);
    let afterBytes = beforeBytes, removedGroups = 0, removedFiles = 0, protectedBytes = 0;
    for (const group of groups) {
      if (isProtected(group, leases) || now - group.updated < DAY) { protectedBytes += group.bytes; continue; }
      const expired = policy.days > 0 && now - group.updated >= policy.days * DAY;
      if (!expired && !(policy.maxBytes > 0 && afterBytes > policy.maxBytes)) continue;
      try {
        const removed = options.dryRun ? { bytes: group.bytes, files: group.files.length } : removeGroup(group, path.projects);
        afterBytes -= removed.bytes;
        removedFiles += removed.files;
        if (removed.files === group.files.length) removedGroups++;
      } catch { }
    }
    if (!options.dryRun) removeEmptyProjects(path.projects, { now, leases, activity });
    const report = { beforeBytes, afterBytes, removedGroups, removedFiles, protectedBytes,
      overBudget: policy.maxBytes > 0 && afterBytes > policy.maxBytes };
    if (!options.dryRun) writeFileSync(path.state, JSON.stringify({ at: now, ...report }), { mode: 0o600 });
    return report;
  });
}

export function protectSessionStorage(store: string, owners: readonly string[], env: NodeJS.ProcessEnv, cwd?: string): () => void {
  const path = paths(env, cwd);
  if (!managedStore(store, path.projects)) return () => {};
  const file = join(path.leases, `${randomUUID()}.json`);
  withLockSync(path.state, () => {
    if (existsSync(path.leases) && !regularDirectory(path.leases)) throw new Error("Directory lease sessioni non valida");
    mkdirSync(path.leases, { recursive: true, mode: 0o700 });
    writeFileSync(file, JSON.stringify({ pid: process.pid, store: resolve(store), owners }), { flag: "wx", mode: 0o600 });
  });
  return () => { try { unlinkSync(file); } catch { } };
}

export function maintainSessionStorage(env: NodeJS.ProcessEnv, cwd?: string): void {
  try {
    const report = cleanSessionStorage(env, { cwd });
    if (report?.overBudget) process.stderr.write("[talos] quota storico superata: sessioni attive/recenti protette; pulizia rinviata.\n");
  } catch { }
}
