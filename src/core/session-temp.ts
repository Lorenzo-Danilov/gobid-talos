import { existsSync, lstatSync, mkdirSync, readdirSync, rmSync, rmdirSync, statSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { talosConfigDir } from "./env-paths.js";
import { storageRetentionPolicy } from "./storage-retention.js";


const DAY = 86_400_000;
const NAME = /^[A-Za-z0-9._-]{1,200}$/;

function uidTag(): string {
  try { const uid = process.getuid?.(); if (uid !== undefined) return String(uid); } catch { }
  try { return userInfo().username.replace(/[^A-Za-z0-9._-]/g, "_") || "user"; } catch { return "user"; }
}

export function talosTempRoot(env: NodeJS.ProcessEnv): string {
  return join(resolve(env["TALOS_TMPDIR"]?.trim() || tmpdir()), `talos-${uidTag()}`);
}

export function sessionTempDir(env: NodeJS.ProcessEnv, sessionDir: string, sessionId: string): string | null {
  const project = basename(dirname(resolve(sessionDir)));
  if (!NAME.test(project) || !NAME.test(sessionId)) return null;
  return join(talosTempRoot(env), project, sessionId);
}

export function sessionScratchpad(env: NodeJS.ProcessEnv, sessionDir: string, sessionId: string): string | null {
  const dir = sessionTempDir(env, sessionDir, sessionId);
  if (!dir) return null;
  const scratchpad = join(dir, "scratchpad");
  try {
    const root = talosTempRoot(env);
    mkdirSync(root, { recursive: true, mode: 0o700 });
    if (lstatSync(root).isSymbolicLink()) return null;
    mkdirSync(scratchpad, { recursive: true, mode: 0o700 });
    if (lstatSync(dir).isSymbolicLink() || lstatSync(scratchpad).isSymbolicLink()) return null;
    return scratchpad;
  } catch { return null; }
}

export function withSessionTempRoot(roots: readonly string[] | undefined, scratchpad: string | null): readonly string[] | undefined {
  if (roots === undefined || !scratchpad) return roots;
  const sessionDir = dirname(scratchpad);
  return roots.includes(sessionDir) ? roots : [...roots, sessionDir];
}

export function sessionImagesDir(env: NodeJS.ProcessEnv, sessionDir: string, sessionId: string): string | null {
  const scratchpad = sessionScratchpad(env, sessionDir, sessionId);
  if (!scratchpad) return null;
  const images = join(dirname(scratchpad), "images");
  try {
    mkdirSync(images, { recursive: true, mode: 0o700 });
    return lstatSync(images).isSymbolicLink() ? null : images;
  } catch { return null; }
}

export interface TempSweepReport { readonly removed: number; readonly bytes: number; readonly kept: number }

function realDir(path: string): boolean {
  try { const s = lstatSync(path); return s.isDirectory() && !s.isSymbolicLink(); } catch { return false; }
}

function measure(path: string): { mtimeMs: number; bytes: number } {
  let mtimeMs = 0, bytes = 0, seen = 0;
  const walk = (current: string, depth: number): void => {
    if (seen++ > 20_000) return;
    let s;
    try { s = lstatSync(current); } catch { return; }
    mtimeMs = Math.max(mtimeMs, s.mtimeMs);
    if (s.isSymbolicLink()) return;
    if (s.isFile()) { bytes += s.size; return; }
    if (!s.isDirectory() || depth > 12) return;
    let names: string[] = [];
    try { names = readdirSync(current); } catch { return; }
    for (const name of names) walk(join(current, name), depth + 1);
  };
  walk(path, 0);
  return { mtimeMs, bytes };
}

export function sweepSessionTemp(env: NodeJS.ProcessEnv, options: { readonly now?: number; readonly dryRun?: boolean; readonly cwd?: string } = {}): TempSweepReport {
  const report = { removed: 0, bytes: 0, kept: 0 };
  if (env["TALOS_STORAGE_CLEANUP"] === "0") return report;
  const root = talosTempRoot(env);
  if (!realDir(root)) return report;
  const now = options.now ?? Date.now();
  const { days } = storageRetentionPolicy(env);
  const projects = join(resolve(options.cwd ?? process.cwd(), talosConfigDir(env)), "projects");
  let projectNames: string[] = [];
  try { projectNames = readdirSync(root); } catch { return report; }
  for (const project of projectNames) {
    const projectDir = join(root, project);
    if (!NAME.test(project) || !realDir(projectDir)) continue;
    let sessions: string[] = [];
    try { sessions = readdirSync(projectDir); } catch { continue; }
    for (const session of sessions) {
      const dir = join(projectDir, session);
      if (!NAME.test(session) || !realDir(dir)) continue;
      const rel = relative(root, dir);
      if (!rel || rel.startsWith("..") || rel.split(sep).length !== 2) continue;
      const { mtimeMs, bytes } = measure(dir);
      const transcript = join(projects, project, "sessions", `${session}.jsonl`);
      let transcriptAt = 0;
      try { transcriptAt = statSync(transcript).mtimeMs; } catch { }
      const newest = Math.max(mtimeMs, transcriptAt);
      const orphan = !existsSync(transcript) && now - mtimeMs >= DAY;
      const expired = days > 0 && now - newest >= days * DAY;
      if (!orphan && !expired) { report.kept++; continue; }
      try {
        if (!options.dryRun) rmSync(dir, { recursive: true, force: true });
        report.removed++;
        report.bytes += bytes;
      } catch { report.kept++; }
    }
    if (!options.dryRun) { try { if (!readdirSync(projectDir).length) rmdirSync(projectDir); } catch { } }
  }
  return report;
}
