import { existsSync, lstatSync, mkdirSync, readdirSync, renameSync, rmdirSync } from "node:fs";
import { join } from "node:path";
import { validateSessionId } from "./session.js";


export type SessionArtifactKind = "tool-outputs" | "attachments";

export const LEGACY_CATEGORY_DIRS = ["usage", "timing", "context-fabric", "tool-outputs"] as const;

const RESERVED_DIRS = new Set<string>([...LEGACY_CATEGORY_DIRS, "queues", "team-handoffs"]);

export const LEGACY_SIDECARS = {
  memory: ".memory.events.jsonl",
  rooms: ".rooms.jsonl",
  attachments: ".rooms.jsonl.attachments",
} as const;

export function legacyToolOutputName(scope: string): string {
  return String(scope || "").replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 120);
}

export function legacyArtifactDir(sessionDir: string, scope: string, kind: SessionArtifactKind): string {
  return kind === "tool-outputs"
    ? join(sessionDir, "tool-outputs", legacyToolOutputName(scope))
    : join(sessionDir, `${scope}${LEGACY_SIDECARS.attachments}`);
}

export function plainScope(scope: string): string | null {
  try {
    const id = validateSessionId(scope);
    return legacyToolOutputName(id) === id && !RESERVED_DIRS.has(id) ? id : null;
  } catch {
    return null;
  }
}

function isRealDir(path: string): boolean {
  try { const stat = lstatSync(path); return stat.isDirectory() && !stat.isSymbolicLink(); } catch { return false; }
}

export function removeIfEmpty(path: string): void {
  try { if (isRealDir(path) && readdirSync(path).length === 0) rmdirSync(path); } catch { }
}

export function sessionArtifactDir(sessionDir: string, scope: string, kind: SessionArtifactKind): string {
  const legacy = legacyArtifactDir(sessionDir, scope, kind);
  const id = plainScope(scope);
  if (!id) return legacy;
  const current = join(sessionDir, id, kind);
  if (existsSync(current) || !isRealDir(legacy)) return current;
  try {
    mkdirSync(join(sessionDir, id), { recursive: true, mode: 0o700 });
    renameSync(legacy, current);
    if (kind === "tool-outputs") removeIfEmpty(join(sessionDir, "tool-outputs"));
    return current;
  } catch {
    return existsSync(current) ? current : legacy;
  }
}
