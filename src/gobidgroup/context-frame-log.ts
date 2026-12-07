import { existsSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { plainScope } from "../core/session-layout.js";
import { appendSessionRecords, readSessionRecords, sessionLogFile } from "../core/session-log.js";
import { withLockSync } from "./file-lock.js";


export const FRAME_INDEX_FILE = ".context-frames.jsonl";
const COMPACT_AFTER_ROWS = 2_000;

export interface FrameIndexEntry {
  readonly owner: string;
  readonly projectKey: string;
  readonly scope: string;
  readonly updatedAt: number;
  readonly turn: number;
}

interface FrameLike {
  readonly owner: string;
  readonly projectKey: string;
  readonly updatedAt: number;
  readonly turn: number;
  readonly receipt: { readonly memoryScopeId?: string } | null;
}

export function frameLogOwner(owner: string, safeName: (value: string) => string): string | null {
  const id = plainScope(owner);
  return id && safeName(id) === id ? id : null;
}

export function frameIndexPath(sessionDir: string): string {
  return join(sessionDir, FRAME_INDEX_FILE);
}

export function appendFrame(sessionDir: string, owner: string, frame: FrameLike): void {
  appendSessionRecords(sessionDir, owner, [{ type: "context_frame", data: frame }]);
  indexFrame(sessionDir, owner, frame);
}

export function indexFrame(sessionDir: string, owner: string, frame: FrameLike): void {
  const entry: FrameIndexEntry = {
    owner,
    projectKey: frame.projectKey,
    scope: typeof frame.receipt?.memoryScopeId === "string" ? frame.receipt.memoryScopeId : "",
    updatedAt: Number(frame.updatedAt) || 0,
    turn: Number(frame.turn) || 0,
  };
  const index = frameIndexPath(sessionDir);
  const line = JSON.stringify({ type: "context_frame", data: entry }) + "\n";
  writeFileSync(index, line, { flag: "a", encoding: "utf8", mode: 0o600 });
  if (readSessionRecords(index, "context_frame").records.length > COMPACT_AFTER_ROWS) compactIndex(sessionDir);
}

export function latestFrame(sessionDir: string, owner: string): unknown {
  const rows = readSessionRecords(sessionLogFile(sessionDir, owner), "context_frame").records;
  for (let i = rows.length - 1; i >= 0; i--) if (!rows[i]!.legacy) return rows[i]!.data;
  return rows.length ? rows[rows.length - 1]!.data : null;
}

export function frameIndex(sessionDir: string): ReadonlyMap<string, FrameIndexEntry> {
  const out = new Map<string, FrameIndexEntry>();
  for (const row of readSessionRecords<FrameIndexEntry>(frameIndexPath(sessionDir), "context_frame").records) {
    const entry = row.data;
    if (!entry || typeof entry.owner !== "string" || typeof entry.projectKey !== "string") continue;
    out.set(entry.owner, entry);
  }
  for (const owner of [...out.keys()]) {
    try { if (!existsSync(sessionLogFile(sessionDir, owner))) out.delete(owner); } catch { out.delete(owner); }
  }
  return out;
}

function compactIndex(sessionDir: string): void {
  const index = frameIndexPath(sessionDir);
  try {
    withLockSync(index, () => {
      const rows = [...frameIndex(sessionDir).values()];
      const temp = `${index}.${process.pid}.tmp`;
      writeFileSync(temp, rows.map((data) => JSON.stringify({ type: "context_frame", data }) + "\n").join(""), { mode: 0o600 });
      renameSync(temp, index);
    });
  } catch { }
}
