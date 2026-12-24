import { createHash } from "node:crypto";
import { existsSync, lstatSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { talosConfigDir } from "./env-paths.js";
import { LEGACY_SIDECARS } from "./session-layout.js";
import { hasLegacySessionData, migrateLegacySession } from "./session-migration.js";
import { cleanSessionStorage, removeEmptyProjects, storageRetentionPolicy } from "./storage-retention.js";
import { sweepSessionTemp, talosTempRoot } from "./session-temp.js";
import { inItalian, type Translator } from "./translator.js";


const TEST_PROJECT = /^(talos-[a-z0-9-]+-[A-Za-z0-9]{6})-([a-f0-9]{24})$/;
const PROJECT = /^[a-zA-Z0-9._-]+-[a-f0-9]{24}$/;

const SESSION_DATA_DIRS = new Set(["usage", "timing", "context-fabric", "tool-outputs", "queues", "team-handoffs"]);
const SESSION_DATA_FILE = /(\.jsonl|\.(tuner|castle|vision|patches|ramification|kingdom\.cursors)\.json|\.tmp)$/;
const SESSION_METADATA = new Set([".legacy-import.json", ".context-frames.jsonl", "session-index.json"]);

export interface RemovedProject {
  readonly name: string;
  readonly files: number;
  readonly bytes: number;
}

export interface CompactedSession {
  readonly project: string;
  readonly id: string;
  readonly components: readonly string[];
  readonly absorbedFiles: number;
  readonly movedFiles: number;
}

export interface StorageCleanReport {
  readonly configDir: string;
  readonly dryRun: boolean;
  readonly projectsBefore: number;
  readonly filesBefore: number;
  readonly bytesBefore: number;
  readonly testProjects: readonly RemovedProject[];
  readonly keptTestProjects: readonly { readonly name: string; readonly reason: string }[];
  readonly compacted: readonly CompactedSession[];
  readonly emptyProjects: readonly string[];
  readonly filesAfter: number;
  readonly retention: { readonly days: number; readonly groups: number; readonly files: number; readonly bytes: number } | null;
  readonly temp: { readonly root: string; readonly removed: number; readonly kept: number; readonly bytes: number } | null;
}

interface Inventory { files: number; bytes: number; onlySessionData: boolean; reason: string }

function inventory(dir: string): Inventory {
  const out: Inventory = { files: 0, bytes: 0, onlySessionData: true, reason: "" };
  const deny = (reason: string) => { if (out.onlySessionData) { out.onlySessionData = false; out.reason = reason; } };
  const walk = (path: string, depth: number, sessions: boolean): void => {
    for (const name of readdirSync(path)) {
      const child = join(path, name);
      const stat = lstatSync(child);
      if (stat.isSymbolicLink()) { deny(`collegamento simbolico ${name}`); continue; }
      if (depth === 0) {
        if (name !== "sessions" || !stat.isDirectory()) deny(`contiene ${name}`);
        else walk(child, 1, true);
        continue;
      }
      if (stat.isDirectory()) {
        if (depth === 1 && sessions && !(SESSION_DATA_DIRS.has(name) || name.endsWith(LEGACY_SIDECARS.attachments)
          || name.endsWith(".lock") || existsSync(join(path, `${name}.jsonl`)))) deny(`cartella sconosciuta ${name}`);
        walk(child, depth + 1, sessions);
        continue;
      }
      out.files++;
      out.bytes += stat.size;
      if (depth === 1 && !(SESSION_DATA_FILE.test(name) || SESSION_METADATA.has(name))) deny(`file sconosciuto ${name}`);
    }
  };
  try { walk(dir, 0, false); } catch (error) { deny(`illeggibile: ${(error as Error).message}`); }
  return out;
}

function tempRoots(env: NodeJS.ProcessEnv): string[] {
  const roots = [tmpdir(), env["TMPDIR"], env["TEMP"], env["TMP"], "/tmp", "/var/tmp"]
    .filter((root): root is string => Boolean(root));
  const out = new Set<string>();
  for (const root of roots) {
    out.add(resolve(root));
    try { out.add(realpathSync.native(root)); } catch { }
  }
  return [...out];
}

function testCwdExists(prefix: string, digest: string, roots: readonly string[]): boolean {
  for (const root of roots) {
    const candidate = join(root, prefix);
    if (!existsSync(candidate)) continue;
    let canonical = candidate;
    try { canonical = realpathSync.native(candidate); } catch { }
    if (process.platform === "win32") canonical = canonical.toLowerCase();
    if (createHash("sha256").update(canonical).digest("hex").slice(0, 24) === digest) return true;
  }
  return false;
}

function countFilesDeep(dir: string): number {
  let files = 0;
  const walk = (path: string) => {
    for (const name of readdirSync(path)) {
      const child = join(path, name);
      const stat = lstatSync(child);
      if (stat.isDirectory() && !stat.isSymbolicLink()) walk(child);
      else files++;
    }
  };
  try { walk(dir); } catch { }
  return files;
}

function sessionIds(sessionDir: string): string[] {
  const ids = new Set<string>();
  const add = (name: string, suffix: string) => { if (name.endsWith(suffix) && name.length > suffix.length) ids.add(name.slice(0, -suffix.length)); };
  let names: string[] = [];
  try { names = readdirSync(sessionDir); } catch { return []; }
  for (const name of names) {
    if (name.startsWith(".")) continue;
    for (const suffix of [LEGACY_SIDECARS.memory, LEGACY_SIDECARS.rooms, LEGACY_SIDECARS.attachments]) add(name, suffix);
    if (name.endsWith(".jsonl") && !/\.(memory\.events|rooms|decisions|contracts|test-failures|kingdom\.bus)\.jsonl$/.test(name)) add(name, ".jsonl");
  }
  for (const [category, suffix] of [["usage", ".jsonl"], ["timing", ".jsonl"], ["context-fabric", ".json"], ["tool-outputs", ""]] as const) {
    try { for (const name of readdirSync(join(sessionDir, category))) suffix ? add(name, suffix) : ids.add(name); } catch { }
  }
  return [...ids].sort();
}

export function cleanStorage(env: NodeJS.ProcessEnv, options: { readonly dryRun?: boolean; readonly now?: number } = {}): StorageCleanReport {
  const dryRun = options.dryRun === true;
  const now = options.now ?? Date.now();
  const configDir = resolve(talosConfigDir(env));
  const projects = join(configDir, "projects");
  const names = (() => { try { return readdirSync(projects).sort(); } catch { return []; } })();
  let filesBefore = 0, bytesBefore = 0;
  const testProjects: RemovedProject[] = [];
  const keptTestProjects: { name: string; reason: string }[] = [];
  const roots = tempRoots(env);
  const survivors: string[] = [];
  for (const name of names) {
    const dir = join(projects, name);
    try { if (!lstatSync(dir).isDirectory() || lstatSync(dir).isSymbolicLink()) continue; } catch { continue; }
    const inv = inventory(dir);
    filesBefore += inv.files;
    bytesBefore += inv.bytes;
    const match = TEST_PROJECT.exec(name);
    if (!match) { survivors.push(name); continue; }
    if (testCwdExists(match[1]!, match[2]!, roots)) { keptTestProjects.push({ name, reason: "cwd ancora esistente" }); survivors.push(name); continue; }
    if (!inv.onlySessionData) { keptTestProjects.push({ name, reason: inv.reason }); survivors.push(name); continue; }
    if (!dryRun) {
      try { rmSync(dir, { recursive: true, force: true }); }
      catch (error) { keptTestProjects.push({ name, reason: `rimozione fallita: ${(error as Error).message}` }); survivors.push(name); continue; }
    }
    testProjects.push({ name, files: inv.files, bytes: inv.bytes });
  }

  const compacted: CompactedSession[] = [];
  let newFiles = 0;
  const indexed = new Set<string>();
  for (const name of survivors) {
    if (!PROJECT.test(name)) continue;
    const sessionDir = join(projects, name, "sessions");
    for (const id of sessionIds(sessionDir)) {
      if (!hasLegacySessionData(sessionDir, id)) continue;
      try {
        const created = !existsSync(join(sessionDir, `${id}.jsonl`));
        const report = migrateLegacySession(sessionDir, id, { dryRun });
        if (report.components.length) {
          if (created) newFiles++;
          if (report.components.includes("context_frame")) indexed.add(name);
          compacted.push({ project: name, id, components: report.components, absorbedFiles: report.files, movedFiles: report.moved });
        }
      } catch { }
    }
  }

  const emptyProjects = removeEmptyProjects(projects, { dryRun, now })
    .filter((name) => !testProjects.some((project) => project.name === name));
  const absorbed = compacted.reduce((sum, session) => sum + session.absorbedFiles, 0);
  const filesAfter = dryRun
    ? filesBefore - testProjects.reduce((sum, project) => sum + project.files, 0) - absorbed + newFiles
      + [...indexed].filter((name) => !existsSync(join(projects, name, "sessions", ".context-frames.jsonl"))).length
      - emptyProjects.reduce((sum, name) => sum + countFilesDeep(join(projects, name)), 0)
    : countFilesDeep(projects);

  const policy = storageRetentionPolicy(env);
  let retention: StorageCleanReport["retention"] = null;
  try {
    const preview = cleanSessionStorage(env, { dryRun: true, force: true, now,
      excludeProjects: new Set(testProjects.map((project) => project.name)) });
    if (preview) retention = { days: policy.days, groups: preview.removedGroups, files: preview.removedFiles, bytes: preview.beforeBytes - preview.afterBytes };
  } catch { retention = null; }

  let temp: StorageCleanReport["temp"] = null;
  try { temp = { root: talosTempRoot(env), ...sweepSessionTemp(env, { dryRun, now }) }; } catch { temp = null; }

  return {
    configDir, dryRun, projectsBefore: names.length, filesBefore, bytesBefore,
    testProjects, keptTestProjects, compacted, emptyProjects, filesAfter, retention, temp,
  };
}

function mb(bytes: number): string {
  return `${(bytes / 1_048_576).toFixed(1)} MB`;
}

export function renderStorageCleanReport(report: StorageCleanReport, verbose = false, tr: Translator = inItalian): string {
  const dry = report.dryRun;
  const lines: string[] = [];
  lines.push((dry ? tr("[prova]", "[preview]") + " " : "") + tr("Pulizia di {path}", "Cleaning {path}", { path: report.configDir }));
  lines.push(tr("Prima: {projects} progetti, {files} file, {size}", "Before: {projects} projects, {files} files, {size}", { projects: report.projectsBefore, files: report.filesBefore, size: mb(report.bytesBefore) }));
  const testFiles = report.testProjects.reduce((sum, p) => sum + p.files, 0);
  const testSize = mb(report.testProjects.reduce((sum, p) => sum + p.bytes, 0));
  const tests = { count: report.testProjects.length, files: testFiles, size: testSize };
  lines.push(dry ? tr("Cartelle di prova da rimuovere: {count} ({files} file, {size})", "Test folders to remove: {count} ({files} files, {size})", tests) : tr("Cartelle di prova rimosse: {count} ({files} file, {size})", "Test folders removed: {count} ({files} files, {size})", tests));
  if (verbose) for (const project of report.testProjects) lines.push(`  ${project.name}`);
  if (report.keptTestProjects.length) {
    lines.push(tr("Cartelle di prova tenute, in uso o con altri dati: {count}", "Test folders kept, in use or holding other data: {count}", { count: report.keptTestProjects.length }));
    if (verbose) for (const kept of report.keptTestProjects) lines.push(`  ${kept.name}: ${kept.reason}`);
  }
  if (report.compacted.length) {
    const chats = { count: report.compacted.length };
    lines.push(dry ? tr("Chat da riunire in un solo file: {count}", "Chats to merge into a single file: {count}", chats) : tr("Chat riunite in un solo file: {count}", "Chats merged into a single file: {count}", chats));
    if (verbose) for (const session of report.compacted) lines.push(`  ${session.project}/${session.id}`);
  }
  if (report.emptyProjects.length) {
    const empty = { count: report.emptyProjects.length };
    lines.push(dry ? tr("Cartelle vuote da rimuovere: {count}", "Empty folders to remove: {count}", empty) : tr("Cartelle vuote rimosse: {count}", "Empty folders removed: {count}", empty));
  }
  if (report.temp && report.temp.removed) {
    const temp = { count: report.temp.removed, size: mb(report.temp.bytes) };
    lines.push(dry ? tr("Cartelle temporanee da rimuovere: {count} ({size})", "Temporary folders to remove: {count} ({size})", temp) : tr("Cartelle temporanee rimosse: {count} ({size})", "Temporary folders removed: {count} ({size})", temp));
  }
  lines.push(tr("Dopo: {files} file", "After: {files} files", { files: report.filesAfter }));
  if (report.retention && report.retention.groups) {
    lines.push(tr("Al prossimo avvio Talos eliminerà {count} chat più vecchie di {days} giorni ({size})", "At the next start Talos will delete {count} chats older than {days} days ({size})", { count: report.retention.groups, days: report.retention.days, size: mb(report.retention.bytes) }));
  }
  if (dry) lines.push(tr("Non ho modificato nulla. Per procedere: talos storage clean", "Nothing was changed. To proceed: talos storage clean"));
  return lines.join("\n");
}

export function storageHelp(tr: Translator = inItalian): string {
  return [
    tr("Uso: talos storage clean [--dry-run] [--verbose] [--json]", "Usage: talos storage clean [--dry-run] [--verbose] [--json]"),
    "",
    tr("Libera spazio nella cartella ~/.talos: toglie cartelle di prova, vuote e temporanee", "Frees space in the ~/.talos folder: removes test, empty and temporary folders"),
    tr("e riunisce in un solo file le chat vecchie. Le tue chat non vengono eliminate.", "and merges old chats into a single file. Your chats are not deleted."),
    "",
    "  --dry-run   " + tr("mostra cosa farebbe, senza toccare nulla", "shows what it would do, without changing anything"),
    "  --verbose   " + tr("elenco completo", "full list"),
    "  --json      " + tr("risultati in JSON, per gli script", "results as JSON, for scripts"),
  ].join("\n");
}

export function runStorageCommand(argv: readonly string[], env: NodeJS.ProcessEnv, out: (text: string) => void, tr: Translator = inItalian): number {
  const [action, ...rest] = argv;
  if (!action || action === "--help" || action === "-h" || action === "help") { out(storageHelp(tr)); return 0; }
  if (action !== "clean") { out(tr("Comando sconosciuto: {name}", "Unknown command: {name}", { name: action }) + "\n\n" + storageHelp(tr)); return 2; }
  const unknown = rest.filter((flag) => !["--dry-run", "--verbose", "--json"].includes(flag));
  if (unknown.length) { out(tr("Opzione sconosciuta: {name}", "Unknown option: {name}", { name: unknown.join(" ") }) + "\n\n" + storageHelp(tr)); return 2; }
  const report = cleanStorage(env, { dryRun: rest.includes("--dry-run") });
  out(rest.includes("--json") ? JSON.stringify(report, null, 2) : renderStorageCleanReport(report, rest.includes("--verbose"), tr));
  return 0;
}
