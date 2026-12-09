import { spawn } from "node:child_process";
import { closeSync, linkSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync, writeSync } from "node:fs";
import { dirname, join } from "node:path";
import { talosConfigDir } from "./env-paths.js";
import { parseUpdateVersion } from "./update-check.js";

export interface AutoUpdateResult {
  readonly version: string;
  readonly ok: boolean;
  readonly reason?: string;
  readonly at: number;
}

const lockFile = (env: NodeJS.ProcessEnv) => join(talosConfigDir(env), "update-auto.lock");
const resultFile = (env: NodeJS.ProcessEnv) => join(talosConfigDir(env), "update-result.json");
const logFile = (env: NodeJS.ProcessEnv) => join(talosConfigDir(env), "update.log");
const MAX_WAIT_MS = 12 * 60 * 60 * 1000;

export function processAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; }
  catch (error) { return (error as NodeJS.ErrnoException).code === "EPERM"; }
}

const UNWRITTEN_LOCK_GRACE_MS = 10_000;

function ownerIn(file: string): number | null {
  try { const text = readFileSync(file, "utf8").trim(); const pid = Number(text); return text && Number.isInteger(pid) && pid > 0 ? pid : null; }
  catch { return null; }
}

function lockOwner(env: NodeJS.ProcessEnv): number | null {
  return ownerIn(lockFile(env));
}

function recentlyCreated(file: string): boolean {
  try { return Date.now() - statSync(file).mtimeMs < UNWRITTEN_LOCK_GRACE_MS; }
  catch { return false; }
}

export function autoUpdateRunning(env: NodeJS.ProcessEnv, alive: (pid: number) => boolean = processAlive): boolean {
  const owner = lockOwner(env);
  return owner !== null && alive(owner);
}

function createLock(file: string, pid: number): boolean {
  let fd: number;
  try { fd = openSync(file, "wx", 0o600); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "EEXIST") return false; throw error; }
  try { writeSync(fd, String(pid) + "\n"); } finally { closeSync(fd); }
  return true;
}

export function claimAutoUpdate(env: NodeJS.ProcessEnv, pid: number, alive: (pid: number) => boolean = processAlive): boolean {
  mkdirSync(talosConfigDir(env), { recursive: true, mode: 0o700 });
  const file = lockFile(env);
  for (let attempt = 0; attempt < 3; attempt++) {
    if (createLock(file, pid)) return true;
    const owner = lockOwner(env);
    if (owner === pid) return true;
    if (owner !== null ? alive(owner) : recentlyCreated(file)) return false;
    const stale = `${file}.${pid}.stale`;
    try { renameSync(file, stale); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") continue; throw error; }
    const moved = ownerIn(stale);
    if (moved !== owner && (moved === null || alive(moved))) {
      try { linkSync(stale, file); } catch { }
      rmSync(stale, { force: true });
      return false;
    }
    rmSync(stale, { force: true });
  }
  return false;
}

export function releaseAutoUpdate(env: NodeJS.ProcessEnv, pid: number): void {
  if (lockOwner(env) === pid) rmSync(lockFile(env), { force: true });
}

export function writeAutoUpdateResult(env: NodeJS.ProcessEnv, result: AutoUpdateResult): void {
  try {
    const file = resultFile(env), temporary = `${file}.${process.pid}.tmp`;
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(temporary, JSON.stringify(result) + "\n", { mode: 0o600 });
    renameSync(temporary, file);
  } catch { }
}

export function takeAutoUpdateResult(env: NodeJS.ProcessEnv): AutoUpdateResult | null {
  const file = resultFile(env);
  try {
    const data = JSON.parse(readFileSync(file, "utf8")) as Partial<AutoUpdateResult>;
    rmSync(file, { force: true });
    if (typeof data.version !== "string" || !parseUpdateVersion(data.version) || typeof data.ok !== "boolean" || typeof data.at !== "number") return null;
    return { version: data.version, ok: data.ok, at: data.at, ...(typeof data.reason === "string" ? { reason: data.reason } : {}) };
  } catch { return null; }
}

export async function waitForExit(pid: number, deps: {
  readonly alive?: (pid: number) => boolean;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly maxWaitMs?: number;
  readonly intervalMs?: number;
} = {}): Promise<boolean> {
  const alive = deps.alive ?? processAlive;
  const sleep = deps.sleep ?? (ms => new Promise<void>(resolve => setTimeout(resolve, ms)));
  const interval = deps.intervalMs ?? 1_000;
  for (let waited = 0; waited <= (deps.maxWaitMs ?? MAX_WAIT_MS); waited += interval) {
    if (!alive(pid)) return true;
    await sleep(interval);
  }
  return false;
}

export function scheduleAutoUpdate(env: NodeJS.ProcessEnv, deps: {
  readonly entry?: string;
  readonly parentPid?: number;
  readonly spawnWorker?: typeof spawn;
} = {}): boolean {
  const entry = deps.entry ?? process.argv[1];
  if (!entry || autoUpdateRunning(env)) return false;
  let log: number | null = null;
  try {
    mkdirSync(talosConfigDir(env), { recursive: true, mode: 0o700 });
    log = openSync(logFile(env), "a", 0o600);
    const child = (deps.spawnWorker ?? spawn)(process.execPath, [entry, "update", "--after", String(deps.parentPid ?? process.pid)], {
      detached: true, stdio: ["ignore", log, log], windowsHide: true, shell: false,
      env: { ...env, TALOS_UPDATE_WORKER: "1" },
    });
    child.on("error", () => {});
    child.unref();
    return true;
  } catch { return false; }
  finally { if (log !== null) closeSync(log); }
}
