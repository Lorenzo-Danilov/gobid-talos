import { createHash } from "node:crypto";
import { existsSync, lstatSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { talosConfigDir } from "./env-paths.js";
import { LEGACY_SIDECARS } from "./session-layout.js";
import { hasLegacySessionData, migrateLegacySession } from "./session-migration.js";
import { cleanSessionStorage, removeEmptyProjects, storageRetentionPolicy } from "./storage-retention.js";
import { sweepSessionTemp, talosTempRoot } from "./session-temp.js";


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

export function renderStorageCleanReport(report: StorageCleanReport, verbose = false): string {
  const verb = report.dryRun ? "rimuoverebbe" : "rimosse";
  const lines: string[] = [];
  lines.push(`${report.dryRun ? "[prova] " : ""}Pulizia di ${report.configDir}`);
  lines.push(`Prima: ${report.projectsBefore} cartelle progetto, ${report.filesBefore} file, ${mb(report.bytesBefore)}`);
  const testFiles = report.testProjects.reduce((sum, p) => sum + p.files, 0);
  const testBytes = report.testProjects.reduce((sum, p) => sum + p.bytes, 0);
  lines.push(`Cartelle dei test: ${verb} ${report.testProjects.length} (${testFiles} file, ${mb(testBytes)})`);
  const byPrefix = new Map<string, number>();
  for (const project of report.testProjects) {
    const prefix = TEST_PROJECT.exec(project.name)?.[1]?.replace(/-[A-Za-z0-9]{6}$/, "") ?? project.name;
    byPrefix.set(prefix, (byPrefix.get(prefix) ?? 0) + 1);
  }
  const top = [...byPrefix].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  for (const [prefix, count] of verbose ? top : top.slice(0, 12)) lines.push(`  ${String(count).padStart(5)}  ${prefix}-*`);
  if (!verbose && top.length > 12) lines.push(`  ... altri ${top.length - 12} prefissi (--verbose per l'elenco)`);
  if (report.keptTestProjects.length) {
    lines.push(`Cartelle dei test tenute: ${report.keptTestProjects.length}`);
    for (const kept of report.keptTestProjects.slice(0, verbose ? undefined : 10)) lines.push(`  ${kept.name}: ${kept.reason}`);
  }
  const absorbed = report.compacted.reduce((sum, s) => sum + s.absorbedFiles, 0);
  const moved = report.compacted.reduce((sum, s) => sum + s.movedFiles, 0);
  lines.push(`Sessioni da compattare nel file unico: ${report.compacted.length} (${absorbed} file assorbiti in <id>.jsonl, ${moved} spostati sotto <id>/)`);
  for (const session of report.compacted.slice(0, verbose ? undefined : 15)) {
    lines.push(`  ${session.project}/${session.id}: ${session.components.join(", ")}`);
  }
  if (!verbose && report.compacted.length > 15) lines.push(`  ... altre ${report.compacted.length - 15} sessioni`);
  if (report.emptyProjects.length) lines.push(`Cartelle progetto vuote: ${verb} ${report.emptyProjects.length}`);
  lines.push(`Dopo: ${report.filesAfter} file${report.dryRun ? " (stima)" : ""}`);
  if (report.retention) {
    lines.push(`Pulizia automatica per eta' (cleanupPeriodDays=${report.retention.days}): al prossimo avvio rimuoverebbe ${report.retention.groups} conversazioni (${report.retention.files} file, ${mb(report.retention.bytes)})`);
  }
  if (report.temp) {
    lines.push(`File temporanei di sessione (${report.temp.root}): ${verb} ${report.temp.removed} cartelle (${mb(report.temp.bytes)}), ${report.temp.kept} tenute`);
  }
  return lines.join("\n");
}

export const STORAGE_HELP = `Uso: talos storage clean [--dry-run] [--verbose] [--json]

Pulizia una tantum dello store in ~/.talos (o TALOS_CONFIG_DIR):
  - rimuove le cartelle progetto create dai test (talos-<nome>-XXXXXX-<hash>)
    il cui cwd non esiste piu' e che contengono solo dati di sessione;
  - compatta le sessioni del vecchio layout nel file unico <id>.jsonl + <id>/;
  - rimuove le cartelle progetto rimaste vuote.

  --dry-run   mostra cosa farebbe senza toccare nulla
  --verbose   elenco completo
  --json      report JSON`;

export function runStorageCommand(argv: readonly string[], env: NodeJS.ProcessEnv, out: (text: string) => void): number {
  const [action, ...rest] = argv;
  if (!action || action === "--help" || action === "-h" || action === "help") { out(STORAGE_HELP); return 0; }
  if (action !== "clean") { out(`azione sconosciuta: ${action}\n\n${STORAGE_HELP}`); return 2; }
  const unknown = rest.filter((flag) => !["--dry-run", "--verbose", "--json"].includes(flag));
  if (unknown.length) { out(`opzione sconosciuta: ${unknown.join(" ")}\n\n${STORAGE_HELP}`); return 2; }
  const report = cleanStorage(env, { dryRun: rest.includes("--dry-run") });
  out(rest.includes("--json") ? JSON.stringify(report, null, 2) : renderStorageCleanReport(report, rest.includes("--verbose")));
  return 0;
}
