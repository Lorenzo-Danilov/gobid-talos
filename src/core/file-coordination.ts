import { errorText } from "./values.js";
import { isAbsolute, normalize, resolve, dirname, basename, join } from "node:path";
import { realpathSync } from "node:fs";
import { executionPathKey, localExecutionTarget, type ExecutionTarget } from "./execution-target.js";
import { randomUUID } from "node:crypto";
import { FileLeaseStore, workspaceLeaseDirectory } from "./file-lease-store.js";

export type FileActivityMode = "viewing" | "editing" | "writing";
export type FileActorKind = "human" | "main" | "subagent" | "agent" | "external";

export interface FileActor {
  readonly id: string;
  readonly label: string;
  readonly kind: FileActorKind;
}

export interface FilePresence {
  readonly path: string;
  readonly mode: FileActivityMode;
  readonly actor: FileActor;
  readonly updatedAt: number;
}

export interface FileCoordinationEvent {
  readonly phase: "observed" | "blocked" | "acquired" | "released" | "presence";
  readonly path: string;
  readonly actor: FileActor;
  readonly mode: FileActivityMode;
  readonly others: readonly FilePresence[];
  readonly at: number;
}

export interface FileLease {
  readonly id: string;
  readonly path: string;
  readonly actor: FileActor;
}

export type FileLeaseResult =
  | { readonly ok: true; readonly lease: FileLease }
  | { readonly ok: false; readonly conflicts: readonly FilePresence[] };

export interface FileCoordinationContext {
  readonly hub: FileCoordinationHub;
  readonly actor: FileActor;
  readonly emit?: (event: FileCoordinationEvent) => void;
}

interface StoredPresence extends FilePresence {
  readonly leaseId?: string;
}

const ACTIVE_MODES: ReadonlySet<FileActivityMode> = new Set(["editing", "writing"]);
const EXTERNAL_PRESENCE_TTL_MS = 15_000;

export class FileCoordinationHub {
  private readonly persistent: FileLeaseStore;
  private readonly byPath = new Map<string, Map<string, StoredPresence>>();
  private readonly leases = new Map<string, FileLease>();

  constructor(readonly cwd: string, readonly executionTarget: ExecutionTarget = localExecutionTarget(), leaseDirectory = workspaceLeaseDirectory(cwd, executionTarget)) {
    this.persistent = new FileLeaseStore(leaseDirectory);
  }

  path(value: string): string {
    const absolute = isAbsolute(value) ? value : resolve(this.cwd, value);
    const clean = this.executionTarget.kind === "local" ? canonicalLocalPath(normalize(absolute)) : normalize(absolute);
    return executionPathKey(this.executionTarget, clean);
  }

  list(path?: string, exceptActorId?: string): readonly FilePresence[] {
    this.prune();
    const rows = path
      ? [...(this.byPath.get(this.path(path))?.values() ?? [])]
      : [...this.byPath.values()].flatMap((entries) => [...entries.values()]);
    let shared: readonly FilePresence[] = [];
    try { shared = this.persistent.list(path ? this.path(path) : undefined); } catch { }
    return [...new Map([...rows, ...shared].map((entry) => [entry.path + "\0" + entry.actor.id, entry])).values()]
      .filter((entry) => !exceptActorId || entry.actor.id !== exceptActorId)
      .map((entry) => ({ path: entry.path, mode: entry.mode, actor: entry.actor, updatedAt: entry.updatedAt }))
      .sort((a, b) => b.updatedAt - a.updatedAt || a.actor.label.localeCompare(b.actor.label));
  }

  replaceActorPresence(
    actor: FileActor,
    entries: readonly { readonly path: string; readonly mode: FileActivityMode }[],
  ): readonly FileCoordinationEvent[] {
    this.clearActor(actor.id, false);
    const events: FileCoordinationEvent[] = [];
    for (const entry of entries) {
      const path = this.path(entry.path);
      const others = this.activeConflicts(path, actor.id);
      const at = Date.now();
      this.put({ path, mode: entry.mode, actor, updatedAt: at });
      events.push({ phase: "presence", path, actor, mode: entry.mode, others, at });
    }
    return events;
  }

  observe(pathValue: string, actor: FileActor): readonly FilePresence[] {
    const path = this.path(pathValue);
    const others = this.activeConflicts(path, actor.id);
    this.put({ path, mode: "viewing", actor, updatedAt: Date.now() });
    return others;
  }

  acquire(pathValue: string, actor: FileActor): FileLeaseResult {
    const path = this.path(pathValue);
    const conflicts = this.activeConflicts(path, actor.id);
    if (conflicts.length) return { ok: false, conflicts };
    const lease: FileLease = {
      id: `fl-${randomUUID()}`,
      path,
      actor,
    };
    try {
      const shared = this.persistent.acquire(lease);
      if (shared.length) return { ok: false, conflicts: shared };
    } catch (error) {
      return { ok: false, conflicts: [this.storageFailure(path, error)] };
    }
    this.leases.set(lease.id, lease);
    this.put({ path, mode: "writing", actor, updatedAt: Date.now(), leaseId: lease.id });
    return { ok: true, lease };
  }

  validate(lease: FileLease): readonly FilePresence[] {
    try { return [...this.activeConflicts(lease.path, lease.actor.id), ...this.persistent.validate(lease)]; }
    catch (error) { return [this.storageFailure(lease.path, error)]; }
  }

  async acquireAsync(pathValue: string, actor: FileActor, signal?: AbortSignal): Promise<FileLeaseResult> {
    const path = this.path(pathValue);
    const conflicts = this.activeConflicts(path, actor.id);
    if (conflicts.length) return { ok: false, conflicts };
    const lease: FileLease = { id: `fl-${randomUUID()}`, path, actor };
    try {
      const shared = await this.persistent.acquireAsync(lease, signal);
      if (shared.length) return { ok: false, conflicts: shared };
    } catch (error) { return { ok: false, conflicts: [this.storageFailure(path, error)] }; }
    this.leases.set(lease.id, lease);
    this.put({ path, mode: "writing", actor, updatedAt: Date.now(), leaseId: lease.id });
    return { ok: true, lease };
  }

  async releaseAsync(lease: FileLease): Promise<void> {
    try { await this.persistent.releaseAsync(lease); } catch { }
    this.forgetLease(lease);
  }

  release(lease: FileLease): void {
    try { this.persistent.release(lease); } catch { }
    this.forgetLease(lease);
  }

  private forgetLease(lease: FileLease): void {
    this.leases.delete(lease.id);
    const entries = this.byPath.get(lease.path);
    const current = entries?.get(lease.actor.id);
    if (current?.leaseId === lease.id) entries?.delete(lease.actor.id);
    if (entries && entries.size === 0) this.byPath.delete(lease.path);
  }

  clearActor(actorId: string, includeLeases = true): void {
    for (const [path, entries] of this.byPath) {
      const current = entries.get(actorId);
      if (current && (includeLeases || !current.leaseId)) entries.delete(actorId);
      if (!entries.size) this.byPath.delete(path);
    }
    if (includeLeases) {
      for (const lease of this.leases.values()) {
        if (lease.actor.id === actorId) this.release(lease);
      }
    }
  }

  private activeConflicts(path: string, actorId: string): FilePresence[] {
    this.prune(path);
    return [...(this.byPath.get(path)?.values() ?? [])]
      .filter((entry) => entry.actor.id !== actorId && ACTIVE_MODES.has(entry.mode))
      .map(({ leaseId: _leaseId, ...entry }) => entry);
  }

  private storageFailure(path: string, error: unknown): FilePresence {
    return { path, mode: "writing", updatedAt: Date.now(), actor: { id: "lease-store", kind: "external",
      label: "coordinamento file non disponibile: " + (errorText(error)) } };
  }

  private put(entry: StoredPresence): void {
    let entries = this.byPath.get(entry.path);
    if (!entries) {
      entries = new Map();
      this.byPath.set(entry.path, entries);
    }
    entries.set(entry.actor.id, entry);
  }

  private prune(onlyPath?: string): void {
    const cutoff = Date.now() - EXTERNAL_PRESENCE_TTL_MS;
    const paths = onlyPath ? [onlyPath] : [...this.byPath.keys()];
    for (const path of paths) {
      const entries = this.byPath.get(path);
      if (!entries) continue;
      for (const [actorId, entry] of entries) {
        const external = entry.actor.kind === "human" || entry.actor.kind === "external";
        if (external && !entry.leaseId && entry.updatedAt < cutoff) entries.delete(actorId);
      }
      if (!entries.size) this.byPath.delete(path);
    }
  }
}

function canonicalLocalPath(path: string): string {
  let parent = path;
  const tail: string[] = [];
  for (;;) {
    try { return join(realpathSync(parent), ...tail); } catch { }
    const next = dirname(parent);
    if (next === parent) return path;
    tail.unshift(basename(parent)); parent = next;
  }
}

export function fileActor(id: string, label: string, kind: FileActorKind): FileActor {
  return Object.freeze({ id: id.trim(), label: label.trim() || id.trim(), kind });
}

export function withFileActor(context: FileCoordinationContext, actor: FileActor): FileCoordinationContext {
  return { ...context, actor };
}

export function formatFileConflicts(conflicts: readonly FilePresence[]): string {
  return conflicts
    .map((entry) => `${entry.actor.label} (${entry.mode === "writing" ? "sta scrivendo" : "sta modificando"})`)
    .join(", ");
}
