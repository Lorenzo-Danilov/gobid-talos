import { readdirSync, readFileSync, statSync, watch, type FSWatcher } from "node:fs";
import { join, resolve } from "node:path";
import { frameIndex } from "./context-frame-log.js";

interface ScopeFrame { readonly projectKey: string; readonly scope: string; readonly updatedAt: number; readonly stamp: string }
interface Catalog {
  readonly frames: Map<string, ScopeFrame>;
  readonly dirty: Set<string>;
  directoryStamp: string;
  reconciledAt: number;
  watcher?: FSWatcher;
}
const catalogs = new Map<string, Catalog>();
const RECONCILE_MS = 30_000;

function fileStamp(path: string): string {
  try { const stat = statSync(path); return stat.size + ":" + stat.mtimeMs + ":" + stat.ctimeMs; }
  catch { return ""; }
}

export function projectMemoryScopes(sessionDir: string, projectKey: string): readonly string[] {
  const dir = resolve(sessionDir, "context-fabric");
  let catalog = catalogs.get(dir);
  if (!catalog) {
    catalog = { frames: new Map(), dirty: new Set(), directoryStamp: "", reconciledAt: 0 };
    catalogs.set(dir, catalog);
    if (catalogs.size > 32) {
      const oldest = catalogs.keys().next().value!;
      catalogs.get(oldest)?.watcher?.close(); catalogs.delete(oldest);
    }
  }
  const directoryStamp = fileStamp(dir);
  const reconcile = Date.now() - catalog.reconciledAt >= RECONCILE_MS;
  if (reconcile || directoryStamp !== catalog.directoryStamp) {
    let files: string[] = [];
    try { files = readdirSync(dir).filter((name) => name.endsWith(".json")); } catch { }
    const names = new Set(files);
    for (const name of catalog.frames.keys()) if (!names.has(name)) catalog.frames.delete(name);
    for (const name of files) {
      if (!catalog.frames.has(name) || reconcile && catalog.frames.get(name)!.stamp !== fileStamp(join(dir, name))) catalog.dirty.add(name);
    }
    catalog.directoryStamp = directoryStamp;
    catalog.reconciledAt = Date.now();
    if (!catalog.watcher && directoryStamp) {
      try {
        const target = catalog;
        catalog.watcher = watch(dir, { persistent: false }, (_event, name) => {
          if (name?.toString().endsWith(".json")) target.dirty.add(name.toString());
        });
        catalog.watcher.on("error", () => { target.watcher?.close(); target.watcher = undefined; target.reconciledAt = 0; });
      } catch { }
    }
  }
  for (const name of catalog.dirty) catalogFrame(catalog, dir, name);
  catalog.dirty.clear();
  const scopes = new Map<string, number>();
  for (const frame of catalog.frames.values()) if (frame.projectKey === projectKey) {
    scopes.set(frame.scope, Math.max(scopes.get(frame.scope) ?? 0, frame.updatedAt));
  }
  try {
    for (const entry of frameIndex(sessionDir).values()) if (entry.projectKey === projectKey && entry.scope) {
      scopes.set(entry.scope, Math.max(scopes.get(entry.scope) ?? 0, entry.updatedAt));
    }
  } catch { }
  return [...scopes].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([scope]) => scope);
}

export function contextFrameWritten(sessionDir: string, path: string): void {
  const dir = resolve(sessionDir, "context-fabric");
  const catalog = catalogs.get(dir);
  if (!catalog) return;
  const name = path.replaceAll("\\", "/").split("/").pop()!;
  catalogFrame(catalog, dir, name);
  catalog.dirty.delete(name);
}

function catalogFrame(catalog: Catalog, dir: string, name: string): void {
  try {
    const path = join(dir, name);
    const frame = JSON.parse(readFileSync(path, "utf8")) as { projectKey?: unknown; updatedAt?: unknown; receipt?: { memoryScopeId?: unknown } };
    const scope = frame.receipt?.memoryScopeId;
    if (typeof frame.projectKey !== "string" || typeof scope !== "string" || !scope) { catalog.frames.delete(name); return; }
    catalog.frames.set(name, { projectKey: frame.projectKey, scope, updatedAt: Number(frame.updatedAt) || 0, stamp: fileStamp(path) });
  } catch { catalog.frames.delete(name); }
}

export function clearContextScopeIndexes(): void {
  for (const catalog of catalogs.values()) catalog.watcher?.close();
  catalogs.clear();
}
