import { readFileSync, writeFileSync, renameSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { withLock, withLockSync } from "../gobidgroup/file-lock.js";
import type { FileLease, FilePresence } from "./file-coordination.js";
import { executionTargetKey, localExecutionTarget, type ExecutionTarget } from "./execution-target.js";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";

interface RecordLease extends FileLease { readonly pid: number; readonly at: number }
type Records = Record<string, RecordLease>;

export function workspaceLeaseDirectory(cwd: string, target: ExecutionTarget = localExecutionTarget()): string {
  let root = resolve(cwd);
  try { root = realpathSync(root); } catch { }
  const workspace = createHash("sha256").update(process.platform === "win32" ? root.toLowerCase() : root).digest("hex");
  return join(tmpdir(), "talos-file-leases", workspace, createHash("sha256").update(executionTargetKey(target)).digest("hex").slice(0, 24));
}

export class FileLeaseStore {
  private readonly path: string;
  constructor(directory: string) { this.path = join(directory, "leases.json"); }

  acquire(lease: FileLease): readonly FilePresence[] {
    return this.transaction((records) => {
      const current = records[lease.path];
      if (current) return [presence(current)];
      records[lease.path] = { ...lease, pid: process.pid, at: Date.now() };
      return [];
    });
  }

  validate(lease: FileLease): readonly FilePresence[] {
    const current = this.read()[lease.path];
    return current?.id === lease.id && current.pid === process.pid ? []
      : current ? [presence(current)] : [{ path: lease.path, mode: "writing", updatedAt: Date.now(),
        actor: { id: "lease-lost", label: "lease di scrittura non piu' valida", kind: "external" } }];
  }

  async acquireAsync(lease: FileLease, signal?: AbortSignal): Promise<readonly FilePresence[]> {
    return withLock(this.path, () => this.update(records => {
      const current = records[lease.path];
      if (current) return [presence(current)];
      records[lease.path] = { ...lease, pid: process.pid, at: Date.now() };
      return [];
    }), {}, signal);
  }

  async releaseAsync(lease: FileLease): Promise<void> {
    await withLock(this.path, () => this.update(records => {
      if (records[lease.path]?.id === lease.id) delete records[lease.path];
    }));
  }

  release(lease: FileLease): void {
    this.transaction((records) => {
      if (records[lease.path]?.id === lease.id) delete records[lease.path];
    });
  }

  list(path?: string): readonly FilePresence[] {
    return Object.values(this.read()).filter((record) => (!path || record.path === path) && alive(record.pid)).map(presence);
  }

  private transaction<T>(fn: (records: Records) => T): T {
    return withLockSync(this.path, () => this.update(fn));
  }

  private update<T>(fn: (records: Records) => T): T {
    const records = this.read();
    for (const [key, record] of Object.entries(records)) if (!alive(record.pid)) delete records[key];
    const value = fn(records);
    const temp = this.path + "." + randomUUID() + ".tmp";
    writeFileSync(temp, JSON.stringify(records), "utf8");
    renameSync(temp, this.path);
    return value;
  }

  private read(): Records {
    try {
      const value: unknown = JSON.parse(readFileSync(this.path, "utf8"));
      if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("registro lease non valido");
      const records = value as Records;
      for (const [key, row] of Object.entries(records)) {
        if (!row || row.path !== key || !row.id || !Number.isInteger(row.pid) || row.pid <= 0 || !row.actor?.id) {
          throw new Error("registro lease non valido");
        }
      }
      return records;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
      throw error;
    }
  }
}

function alive(pid: number): boolean {
  try { process.kill(pid, 0); return true; }
  catch (error) { return (error as NodeJS.ErrnoException).code !== "ESRCH"; }
}

function presence(record: RecordLease): FilePresence {
  return { path: record.path, actor: record.actor, mode: "writing", updatedAt: record.at };
}
