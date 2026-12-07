import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";


export interface FileLockOptions {
  readonly staleMs?: number;
  readonly timeoutMs?: number;
  readonly retryMs?: number;
}

const DEFAULT_STALE_MS = 10_000;
const DEFAULT_TIMEOUT_MS = 5_000;
const DEFAULT_RETRY_MS = 15;
const STEAL_GUARD_STALE_MS = 2_000;
const OWNERLESS_STALE_MS = 500;

function lockDirFor(target: string): string {
  return `${target}.lock`;
}

function errorCode(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException | undefined)?.code;
}

function sleepSync(ms: number): void {
  if (ms <= 0) return;
  try {
    const shared = new Int32Array(new SharedArrayBuffer(4));
    Atomics.wait(shared, 0, 0, ms);
  } catch {
    const end = Date.now() + ms;
    while (Date.now() < end) {
    }
  }
}

function readOwner(lockDir: string): { pid: number; token: string } | undefined {
  try {
    const [pid, , token] = readFileSync(`${lockDir}/owner`, "utf8").split(":");
    const n = Number(pid);
    return Number.isInteger(n) && n > 0 ? { pid: n, token: token ?? "" } : undefined;
  } catch {
    return undefined;
  }
}

function pidIsDead(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return errorCode(error) === "ESRCH";
  }
}

function isStale(lockDir: string, staleMs: number): boolean {
  try {
    const st = statSync(lockDir);
    const owner = readOwner(lockDir);
    if (owner && pidIsDead(owner.pid)) return true;
    const age = Date.now() - st.mtimeMs;
    return age > (owner ? staleMs : Math.min(staleMs, OWNERLESS_STALE_MS));
  } catch {
    return false;
  }
}

function stealStale(lockDir: string, staleMs: number): boolean {
  const guard = `${lockDir}.steal`;
  try {
    mkdirSync(guard);
  } catch (error) {
    if (errorCode(error) !== "EEXIST") throw error;
    try {
      if (Date.now() - statSync(guard).mtimeMs > STEAL_GUARD_STALE_MS) {
        const trash = `${guard}.${process.pid}.${randomBytes(4).toString("hex")}`;
        renameSync(guard, trash);
        rmSync(trash, { recursive: true, force: true });
      }
    } catch {
    }
    return false;
  }
  try {
    if (!isStale(lockDir, staleMs)) return false;
    const trash = `${lockDir}.stale.${process.pid}.${randomBytes(4).toString("hex")}`;
    try {
      renameSync(lockDir, trash);
    } catch {
      return true;
    }
    rmSync(trash, { recursive: true, force: true });
    return true;
  } finally {
    try {
      rmSync(guard, { recursive: true, force: true });
    } catch {
    }
  }
}

export function acquireLockSync(target: string, opts: FileLockOptions = {}): () => void {
  const staleMs = opts.staleMs ?? DEFAULT_STALE_MS;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const retryMs = opts.retryMs ?? DEFAULT_RETRY_MS;
  const lockDir = lockDirFor(target);
  mkdirSync(dirname(target), { recursive: true });

  const deadline = Date.now() + timeoutMs;
  for (;;) {
    let acquired = false;
    try {
      mkdirSync(lockDir);
      acquired = true;
    } catch (error) {
      if (errorCode(error) !== "EEXIST") throw error;
    }
    if (acquired) {
      const token = randomBytes(8).toString("hex");
      try {
        writeFileSync(`${lockDir}/owner`, `${process.pid}:${Date.now()}:${token}`, "utf8");
      } catch (error) {
        try {
          rmSync(lockDir, { recursive: true, force: true });
        } catch {
        }
        throw error;
      }
      let released = false;
      return () => {
        if (released) return;
        released = true;
        if (readOwner(lockDir)?.token !== token) return;
        try {
          rmSync(lockDir, { recursive: true, force: true });
        } catch {
        }
      };
    }
    if (isStale(lockDir, staleMs) && stealStale(lockDir, staleMs)) continue;
    if (Date.now() >= deadline) {
      throw new Error(`file-lock: timeout acquisendo ${lockDir} (${timeoutMs}ms)`);
    }
    sleepSync(retryMs);
  }
}

export function withLockSync<T>(target: string, fn: () => T, opts?: FileLockOptions): T {
  const release = acquireLockSync(target, opts);
  try {
    return fn();
  } finally {
    release();
  }
}

function isThenable(value: unknown): value is PromiseLike<unknown> {
  return value !== null && (typeof value === "object" || typeof value === "function") && typeof (value as { then?: unknown }).then === "function";
}

export async function withLock<T>(target: string, fn: () => T | Promise<T>, opts: FileLockOptions = {}, signal?: AbortSignal): Promise<T> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const deadline = Date.now() + timeoutMs;
  let release: (() => void) | undefined;
  while (!release) {
    signal?.throwIfAborted();
    try { release = acquireLockSync(target, { ...opts, timeoutMs: 0 }); }
    catch (error) {
      if (Date.now() >= deadline || !/^file-lock: timeout/.test((error as Error)?.message ?? "")) throw error;
      await delay(Math.min(Math.max(1, opts.retryMs ?? DEFAULT_RETRY_MS), deadline - Date.now()), undefined, { signal });
    }
  }
  let result: T | Promise<T>;
  try {
    signal?.throwIfAborted();
    result = fn();
  } catch (error) {
    release();
    throw error;
  }
  if (!isThenable(result)) {
    release();
    return result;
  }
  try { return await result; }
  finally { release(); }
}
