import { existsSync, lstatSync, readdirSync, utimesSync } from "node:fs";
import { join } from "node:path";
import { LEGACY_SIDECARS, legacyArtifactDir, plainScope, removeIfEmpty, sessionArtifactDir, type SessionArtifactKind } from "./session-layout.js";
import { migrateLegacyFile, parseJsonLines, sessionLogFile, type SessionRecord, type SessionRecordType } from "./session-log.js";
import { withLockSync } from "../gobidgroup/file-lock.js";
import { indexFrame } from "../gobidgroup/context-frame-log.js";


export interface SessionMigrationReport {
  readonly id: string;
  readonly components: readonly string[];
  readonly records: number;
  readonly files: number;
  readonly bytes: number;
  readonly moved: number;
}

interface FileSource {
  readonly component: string;
  readonly path: string;
  readonly convert: (raw: string) => readonly SessionRecord[];
}

const rows = (type: SessionRecordType) => (raw: string): SessionRecord[] =>
  parseJsonLines(raw).map((data) => ({ type, data }));

function fileSources(sessionDir: string, id: string): readonly FileSource[] {
  return [
    { component: "memory", path: join(sessionDir, `${id}${LEGACY_SIDECARS.memory}`), convert: rows("memory") },
    { component: "rooms", path: join(sessionDir, `${id}${LEGACY_SIDECARS.rooms}`), convert: rows("room") },
    { component: "usage", path: join(sessionDir, "usage", `${id}.jsonl`), convert: rows("usage") },
    {
      component: "timing",
      path: join(sessionDir, "timing", `${id}.jsonl`),
      convert: rows("timing"),
    },
    {
      component: "context_frame",
      path: join(sessionDir, "context-fabric", `${id}.json`),
      convert: (raw) => {
        try {
          const frame = JSON.parse(raw) as unknown;
          return frame && typeof frame === "object" ? [{ type: "context_frame", data: frame }] : [];
        } catch {
          return [];
        }
      },
    },
  ];
}

function isRealFile(path: string): boolean {
  try { const stat = lstatSync(path); return stat.isFile() && !stat.isSymbolicLink(); } catch { return false; }
}

function isRealDir(path: string): boolean {
  try { const stat = lstatSync(path); return stat.isDirectory() && !stat.isSymbolicLink(); } catch { return false; }
}

function countFiles(dir: string): { files: number } {
  let files = 0;
  const walk = (path: string): void => {
    for (const name of readdirSync(path)) {
      const child = join(path, name);
      const stat = lstatSync(child);
      if (stat.isDirectory() && !stat.isSymbolicLink()) walk(child);
      else files++;
    }
  };
  try { walk(dir); } catch { }
  return { files };
}

export function hasLegacySessionData(sessionDir: string, id: string): boolean {
  if (!plainScope(id)) return false;
  return fileSources(sessionDir, id).some((source) => isRealFile(source.path))
    || (["tool-outputs", "attachments"] as const).some((kind) => isRealDir(legacyArtifactDir(sessionDir, id, kind)));
}

export function migrateLegacySession(sessionDir: string, id: string, options: { readonly dryRun?: boolean } = {}): SessionMigrationReport {
  const scope = plainScope(id);
  const empty: SessionMigrationReport = { id, components: [], records: 0, files: 0, bytes: 0, moved: 0 };
  if (!scope || !hasLegacySessionData(sessionDir, scope)) return empty;
  const log = sessionLogFile(sessionDir, scope);
  const mtime = (path: string) => { try { return lstatSync(path).mtimeMs; } catch { return 0; } };
  const latest = Math.max(mtime(log), ...fileSources(sessionDir, scope).map((source) => mtime(source.path)));
  const run = (): SessionMigrationReport => {
    const components: string[] = [];
    let records = 0, files = 0, bytes = 0, moved = 0;
    for (const source of fileSources(sessionDir, scope)) {
      if (!isRealFile(source.path)) continue;
      let frame: unknown = null;
      const convert = (raw: string) => {
        const converted = source.convert(raw);
        if (source.component === "context_frame") frame = converted[0]?.data ?? null;
        return converted;
      };
      const result = migrateLegacyFile(sessionDir, scope, source.component, source.path, convert, { dryRun: options.dryRun });
      if (!result.migrated) continue;
      const f = frame as { projectKey?: unknown } | null;
      if (!options.dryRun && f && typeof f.projectKey === "string") {
        try { indexFrame(sessionDir, scope, f as Parameters<typeof indexFrame>[2]); } catch { }
      }
      components.push(source.component);
      records += result.records;
      bytes += result.bytes;
      files++;
    }
    for (const kind of ["tool-outputs", "attachments"] as SessionArtifactKind[]) {
      const legacy = legacyArtifactDir(sessionDir, scope, kind);
      if (!isRealDir(legacy)) continue;
      const counted = countFiles(legacy).files;
      if (!options.dryRun) {
        const target = sessionArtifactDir(sessionDir, scope, kind);
        if (target === legacy || existsSync(legacy)) continue;
      }
      components.push(kind);
      moved += counted;
    }
    if (!options.dryRun) {
      for (const dir of ["usage", "timing", "context-fabric", "tool-outputs"]) removeIfEmpty(join(sessionDir, dir));
      if (latest > 0 && files > 0) {
        try { utimesSync(log, new Date(), new Date(latest)); } catch { }
      }
    }
    return { id: scope, components, records, files, bytes, moved };
  };
  if (options.dryRun) return run();
  return withLockSync(sessionLogFile(sessionDir, scope), run, { timeoutMs: 10_000, staleMs: 300_000 });
}

export function migrateLegacySessionQuietly(sessionDir: string, id: string): void {
  try { migrateLegacySession(sessionDir, id); } catch { }
}
