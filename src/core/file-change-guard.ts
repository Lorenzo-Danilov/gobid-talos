import { lstatSync } from "node:fs";
import { resolveFsPath } from "./fs-path.js";
import type { RuleDecision } from "./permission-rules.js";
import type { ToolCallPart } from "./types.js";

interface Snapshots { includes(path: string): boolean; before(path: string): void; after(path: string): void }

function changedPaths(call: ToolCallPart, cwd: string): readonly string[] {
  return ["path", "to"].map(key => call.input[key]).filter((path): path is string => typeof path === "string" && path.trim() !== "").map(path => resolveFsPath(cwd, path));
}

const MAX_SNAPSHOT_BYTES = 32 * 1024 * 1024;

function cannotSnapshot(path: string): boolean {
  try { const info = lstatSync(path); return !info.isFile() || info.size > MAX_SNAPSHOT_BYTES; } catch { return false; }
}

export function refuseBannedChange(call: ToolCallPart, cwd: string, decide: (call: ToolCallPart) => RuleDecision): void {
  for (const path of changedPaths(call, cwd)) {
    if (decide({ ...call, name: "write_file", input: { path } }) === "deny") throw new Error("Modifica negata dalle regole di permesso: " + path);
  }
}

export function snapshotChange(call: ToolCallPart, cwd: string, when: "before" | "after", stores: readonly (Snapshots | undefined)[]): void {
  const paths = changedPaths(call, cwd);
  if (when === "before" && paths.some(cannotSnapshot)) return;
  for (const store of stores) for (const path of paths) if (store?.includes(path)) store[when](path);
}
