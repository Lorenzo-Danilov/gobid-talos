import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, readSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, isAbsolute, join, relative, sep } from "node:path";
import { projectStateDir } from "../core/env-paths.js";
import { withMemoryLock } from "../core/memory-lock.js";
import { retrieve, type RetrievedCandidate } from "./context-retriever.js";
import { planFor, type ReadPlan } from "./code-wiki-read.js";
import { openTalosMem, type TalosMem } from "./talosmem-store.js";
import { talosRecall } from "./talosmem-recall.js";
import { slugify, underRoot, type CodeWikiState, type FileStamp, type SourceFile } from "./code-wiki-model.js";
import { stateCandidates } from "./code-wiki-graph.js";
import { isCommitId } from "./code-wiki-history.js";

const SCAN_IGNORE: ReadonlySet<string> = new Set([
  "node_modules", ".git", "dist", "build", ".next", ".turbo", ".cache", "coverage", ".venv", "venv", "env",
  "__pycache__", ".pytest_cache", ".mypy_cache", ".ruff_cache", "site-packages", "target", ".idea", ".vscode", "output", "tmp",
]);

export interface ScanOptions {
  readonly fileVisible?: (path: string) => boolean;
  readonly maxFiles?: number;
  readonly maxFileBytes?: number;
  readonly plan?: ReadPlan;
  readonly prefix?: string;
}

export interface ScanResult {
  readonly files: SourceFile[];
  readonly truncated: boolean;
  readonly skipped: ReadonlyMap<string, number>;
}

const NOT_CODE = new Set([".md", ".txt", ".json", ".lock", ".png", ".jpg", ".jpeg", ".gif", ".svg", ".ico", ".webp", ".pdf", ".zip",
  ".gz", ".tar", ".map", ".log", ".csv", ".woff", ".woff2", ".ttf", ".eot", ".mp4", ".mp3", ".wav", ".db", ".sqlite", ".bin", ".exe", ".dll", ".so", ".dylib", ".o", ".a", ".class", ".jar", ".pyc"]);

export interface ListedSource {
  readonly path: string;
  readonly full: string;
  readonly stamp: FileStamp;
}

export interface ListResult {
  readonly files: ListedSource[];
  readonly truncated: boolean;
  readonly skipped: ReadonlyMap<string, number>;
}

export function scanSources(root: string, options: ScanOptions = {}): ScanResult {
  const listed = listSources(root, options);
  const files: SourceFile[] = [];
  for (const file of listed.files) {
    try { files.push({ path: file.path, source: readFileSync(file.full, "utf8"), stamp: file.stamp }); } catch { }
  }
  return { files, truncated: listed.truncated, skipped: listed.skipped };
}

export function listSources(root: string, options: ScanOptions = {}): ListResult {
  const plan = options.plan ?? planFor(undefined);
  const maxFiles = Math.max(10, options.maxFiles ?? plan.maxFiles ?? 4000);
  const maxBytes = Math.max(4096, options.maxFileBytes ?? plan.maxFileBytes ?? 1024 * 1024);
  const skipped = new Map<string, number>();
  const mapPath = (rel: string) => options.prefix ? (rel ? `${options.prefix}/${rel}` : options.prefix) : rel;
  const files: ListedSource[] = [];
  const stack = [root];
  while (stack.length) {
    const dir = stack.pop()!;
    let entries: string[];
    try { entries = readdirSync(dir).sort(); } catch { continue; }
    for (const name of entries) {
      if (files.length >= maxFiles) return { files, truncated: true, skipped };
      const full = join(dir, name);
      if (options.fileVisible && !options.fileVisible(full)) continue;
      const rel = (relative(root, full) || name).split(/[\\/]/).join("/");
      let stat;
      try { stat = statSync(full); } catch { continue; }
      if (stat.isDirectory()) {
        if (!SCAN_IGNORE.has(name) && !name.startsWith(".") && !plan.isExcluded(mapPath(rel))) stack.push(full);
        continue;
      }
      if (!stat.isFile() || stat.size > maxBytes || plan.isExcluded(mapPath(rel))) continue;
      if (plan.languageOf(name) === undefined) {
        const dot = name.lastIndexOf(".");
        const ext = dot > 0 ? name.slice(dot).toLowerCase() : "";
        if (ext && ext.length <= 12 && !NOT_CODE.has(ext)) skipped.set(ext, (skipped.get(ext) ?? 0) + 1);
        continue;
      }
      files.push({ path: rel, full, stamp: { mtime: Math.floor(stat.mtimeMs), size: stat.size } });
    }
  }
  return { files, truncated: false, skipped };
}

export function relativeInside(base: string, target: string): string | undefined {
  const rel = relative(base, target);
  if (rel === "") return "";
  if (isAbsolute(rel) || rel === ".." || rel.startsWith(`..${sep}`)) return undefined;
  return rel.split(sep).join("/");
}

export function commonAncestor(a: string, b: string): string {
  const x = a.split(sep), y = b.split(sep);
  let n = 0;
  while (n < x.length && n < y.length && x[n] === y[n]) n++;
  return x.slice(0, n).join(sep) || sep;
}

export function mapName(raw: string): string {
  return slugify(raw).slice(0, 40) || "codice";
}

interface ParsedMap {
  readonly mtimeMs: number;
  readonly ctimeMs: number;
  readonly size: number;
  readonly ino: number;
  readonly state: CodeWikiState;
}

const PARSED_MAPS_LIMIT = 16;
const parsedMaps = new Map<string, ParsedMap>();

function rememberParsed(path: string, state: CodeWikiState): void {
  let info;
  try { info = statSync(path); } catch { parsedMaps.delete(path); return; }
  parsedMaps.delete(path);
  parsedMaps.set(path, { mtimeMs: info.mtimeMs, ctimeMs: info.ctimeMs, size: info.size, ino: info.ino, state });
  for (const oldest of parsedMaps.keys()) {
    if (parsedMaps.size <= PARSED_MAPS_LIMIT) break;
    parsedMaps.delete(oldest);
  }
}

export function clearParsedCodeMaps(): void {
  parsedMaps.clear();
}

interface LegacyState { readonly version: 1; readonly root: string; readonly queries?: readonly string[] }

export class CodeWikiCatalog {
  readonly dir: string;
  readonly mapsDir: string;

  constructor(stateDir: string) {
    this.dir = join(stateDir, "code-wiki");
    this.mapsDir = join(this.dir, "maps");
  }

  static forProject(cwd: string, env: NodeJS.ProcessEnv): CodeWikiCatalog {
    return new CodeWikiCatalog(projectStateDir(cwd, env));
  }

  file(name: string): string { return join(this.mapsDir, `${name}.json`); }
  capsulePath(name: string): string { return join(this.mapsDir, `${name}.talosmem`); }

  names(): string[] {
    this.migrate();
    try { return readdirSync(this.mapsDir).filter((file) => file.endsWith(".json")).map((file) => file.slice(0, -5)).sort(); } catch { return []; }
  }

  load(name: string): CodeWikiState | undefined {
    this.migrate();
    const path = this.file(name);
    let info;
    try { info = statSync(path); } catch { parsedMaps.delete(path); return undefined; }
    const hit = parsedMaps.get(path);
    if (hit && hit.mtimeMs === info.mtimeMs && hit.ctimeMs === info.ctimeMs && hit.size === info.size && hit.ino === info.ino) return hit.state;
    const parsed = JSON.parse(readFileSync(path, "utf8")) as CodeWikiState;
    if (parsed.version !== 2 || !Array.isArray(parsed.nodes) || !Array.isArray(parsed.notes)) throw new Error(`mappa non valida: ${path}`);
    rememberParsed(path, parsed);
    return parsed;
  }

  list(): CodeWikiState[] {
    return this.names().flatMap((name) => { try { const state = this.load(name); return state ? [state] : []; } catch { return []; } });
  }

  find(abs: string): CodeWikiState | undefined {
    const maps = this.list();
    const depth = (state: CodeWikiState) => state.base.split(sep).length;
    const covering = maps.filter((state) => {
      const rel = relativeInside(state.base, abs);
      return rel !== undefined && state.roots.some((root) => underRoot(rel, root));
    });
    if (covering.length) return covering.sort((a, b) => depth(b) - depth(a))[0];
    const inside = maps.filter((state) => relativeInside(state.base, abs) !== undefined);
    if (inside.length) return inside.sort((a, b) => depth(b) - depth(a))[0];
    const below = maps.filter((state) => relativeInside(abs, state.base) !== undefined);
    return below.length === 1 ? below[0] : undefined;
  }

  update<T>(name: string, fn: (state: CodeWikiState | undefined) => { state: CodeWikiState; value: T } | undefined): T | undefined {
    mkdirSync(this.mapsDir, { recursive: true });
    return withMemoryLock(this.dir, () => {
      const result = fn(this.load(name));
      if (!result) return undefined;
      writeState(this.file(name), result.state);
      return result.value;
    });
  }

  remove(name: string): boolean {
    mkdirSync(this.mapsDir, { recursive: true });
    return withMemoryLock(this.dir, () => {
      if (!existsSync(this.file(name))) return false;
      closeCapsule(this.capsulePath(name));
      for (const path of [this.file(name), this.capsulePath(name), `${this.capsulePath(name)}.lock`]) try { unlinkSync(path); } catch { }
      return true;
    });
  }

  private migrate(): void {
    let legacy: string[];
    try { legacy = readdirSync(this.dir).filter((file) => /^[0-9a-f]{12}\.json$/.test(file)); } catch { return; }
    if (!legacy.length) return;
    mkdirSync(this.mapsDir, { recursive: true });
    withMemoryLock(this.dir, () => {
      for (const file of legacy) {
        const path = join(this.dir, file);
        try {
          if (!existsSync(path) || !looksLegacy(path)) continue;
          const old = JSON.parse(readFileSync(path, "utf8")) as LegacyState & Omit<CodeWikiState, "version" | "name" | "base" | "roots">;
          let name = mapName(basename(old.root));
          for (let n = 2; existsSync(this.file(name)); n++) name = `${mapName(basename(old.root))}-${n}`;
          const { root, ...rest } = old;
          const state: CodeWikiState = { ...rest, version: 2, name, base: root, roots: [""], queries: (old.queries ?? []).map((query) => `.: ${query || "(tutto)"}`) };
          writeState(this.file(name), state);
          renameSync(path, `${path}.v1`);
          for (const stale of [path.replace(/\.json$/, ".talosmem"), path.replace(/\.json$/, ".talosmem.lock")]) try { unlinkSync(stale); } catch { }
        } catch { }
      }
    });
  }
}

function writeState(path: string, state: CodeWikiState): void {
  const temp = `${path}.tmp-${process.pid}`;
  parsedMaps.delete(path);
  writeFileSync(temp, JSON.stringify(state));
  renameSync(temp, path);
}

function looksLegacy(path: string): boolean {
  const fd = openSync(path, "r");
  try {
    const head = Buffer.alloc(64);
    const read = readSync(fd, head, 0, head.length, 0);
    return /"version"\s*:\s*1\b/.test(head.subarray(0, read).toString("utf8"));
  } finally { closeSync(fd); }
}


const capsules = new Map<string, TalosMem | null>();
const MAX_OPEN = 4;

function capsuleFor(path: string): TalosMem | undefined {
  let capsule = capsules.get(path);
  if (capsule === undefined) {
    try { capsule = openTalosMem(path, { days: 0 }) ?? null; } catch { capsule = null; }
    capsules.set(path, capsule);
    while (capsules.size > MAX_OPEN) {
      const [oldest, handle] = capsules.entries().next().value!;
      try { handle?.close(); } catch { }
      capsules.delete(oldest);
    }
  }
  return capsule ?? undefined;
}

function closeCapsule(path: string): void {
  const handle = capsules.get(path);
  try { handle?.close(); } catch { }
  capsules.delete(path);
}

export interface GraphSearch {
  readonly results: readonly RetrievedCandidate[];
  readonly engine: "talosmem" | "memoria";
}

export function searchGraph(capsulePath: string, state: CodeWikiState, query: string, limit: number): GraphSearch {
  const pool = stateCandidates(state);
  if (!pool.length) return { results: [], engine: "memoria" };
  const capsule = capsuleFor(capsulePath);
  if (capsule) {
    try {
      capsule.sync(pool, `code-wiki:${state.base}:${state.revision}:${state.builtAt}:${pool.length}`);
      const results = talosRecall(capsule.model, query, { limit, evidence: isCommitId, groupOf: (id) => id.split("#")[0]! }).results;
      capsule.touch(results.map((item) => item.candidate.id));
      return { results, engine: "talosmem" };
    } catch { }
  }
  return { results: retrieve(pool.filter((candidate) => !isCommitId(candidate.id)), { query, limit }), engine: "memoria" };
}

export function closeCodeWikiCapsules(): void {
  for (const handle of capsules.values()) { try { handle?.close(); } catch { } }
  capsules.clear();
}
