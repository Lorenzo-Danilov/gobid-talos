import { execFile } from "node:child_process";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { internalEnvironment } from "../core/internal-env.js";


const GIT_TIMEOUT_MS = 2_000;
const MAX_ENTRIES = 5_000;
const MAX_LISTED = 20;

export interface ChangedFilesSnapshot {
  readonly root: string;
  readonly entries: ReadonlyMap<string, string>;
}

function gitOutput(cwd: string, args: readonly string[]): Promise<string | undefined> {
  return new Promise((resolve) => {
    execFile("git", [...args], { cwd, timeout: GIT_TIMEOUT_MS, maxBuffer: 8 * 1024 * 1024, windowsHide: true,
      env: internalEnvironment(process.env, { GIT_OPTIONAL_LOCKS: "0" }) },
      (error, stdout) => resolve(error ? undefined : stdout));
  });
}

export function changedFilesEnabled(env: NodeJS.ProcessEnv): boolean {
  return !/^(0|off|false|no)$/i.test((env["TALOS_BASH_CHANGED_FILES"] ?? "").trim());
}

export async function snapshotChangedFiles(cwd: string): Promise<ChangedFilesSnapshot | undefined> {
  const root = (await gitOutput(cwd, ["rev-parse", "--show-toplevel"]))?.trim();
  if (!root) return undefined;
  const raw = await gitOutput(root, ["status", "--porcelain=v1", "-z", "--untracked-files=normal"]);
  if (raw === undefined) return undefined;
  const records = raw.split("\0").filter(Boolean);
  if (records.length > MAX_ENTRIES) return undefined;
  const entries = new Map<string, string>();
  for (let i = 0; i < records.length; i++) {
    const record = records[i]!;
    const code = record.slice(0, 2), path = record.slice(3);
    if (code.startsWith("R") || code.startsWith("C")) i++;
    let fingerprint = code;
    try { const info = await stat(join(root, path)); fingerprint += `:${info.mtimeMs}:${info.size}`; }
    catch { fingerprint += ":missing"; }
    entries.set(path, fingerprint);
  }
  return { root, entries };
}

export function diffChangedFiles(before: ChangedFilesSnapshot, after: ChangedFilesSnapshot): string[] {
  if (before.root !== after.root) return [];
  const changed: string[] = [];
  for (const [path, fingerprint] of after.entries) if (before.entries.get(path) !== fingerprint) changed.push(path);
  for (const path of before.entries.keys()) if (!after.entries.has(path)) changed.push(path);
  return changed.sort();
}

export function changedFilesNote(paths: readonly string[]): string {
  if (!paths.length) return "";
  const shown = paths.slice(0, MAX_LISTED).join(", ");
  const more = paths.length > MAX_LISTED ? ` e altri ${paths.length - MAX_LISTED}` : "";
  return `\n[file cambiati mentre il comando girava (anche da altri processi): ${shown}${more}]`;
}
