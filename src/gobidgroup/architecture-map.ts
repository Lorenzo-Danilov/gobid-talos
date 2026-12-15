import { readFileSync, readdirSync, statSync, type Stats } from "node:fs";
import { join, relative } from "node:path";
import { parseSource } from "./code-parser.js";


export interface ArchModuleStat {
  readonly id: string;
  readonly files: number;
  readonly loc: number;
  readonly exports: number;
  readonly testFiles: number;
}

export interface ArchDependency {
  readonly from: string;
  readonly to: string;
  readonly count: number;
}

export interface ArchEntryPoint {
  readonly file: string;
  readonly reason: string;
}

export interface ArchHotspot {
  readonly file: string;
  readonly loc: number;
}

export interface ArchExternal {
  readonly module: string;
  readonly count: number;
}

export interface ArchitectureMap {
  readonly rootName: string;
  readonly files: number;
  readonly loc: number;
  readonly modules: readonly ArchModuleStat[];
  readonly dependencies: readonly ArchDependency[];
  readonly cycles: readonly (readonly string[])[];
  readonly entryPoints: readonly ArchEntryPoint[];
  readonly hotspots: readonly ArchHotspot[];
  readonly externals: readonly ArchExternal[];
  readonly truncated: boolean;
}

export interface ArchSourceFile {
  readonly path: string;
  readonly source: string;
}

export interface BuildArchitectureOptions {
  readonly rootName?: string;
  readonly moduleDepth?: number;
  readonly packageJson?: Record<string, unknown> | null;
  readonly truncated?: boolean;
  readonly top?: number;
}


const CODE_EXT_RE = /\.(?:ts|tsx|js|jsx|mjs|cjs)$/i;
const PY_EXT_RE = /\.py$/i;

export function isArchSourceFile(path: string): boolean {
  return CODE_EXT_RE.test(path) || PY_EXT_RE.test(path);
}

export function moduleIdOf(path: string, depth: number): string {
  const parts = path.split("/");
  parts.pop();
  if (!parts.length) return "(root)";
  return parts.slice(0, Math.max(1, depth)).join("/");
}

export function externalPackageName(module: string): string {
  const m = module.trim();
  if (!m) return "";
  if (m.startsWith("node:")) return m.split("/")[0] ?? m;
  const parts = m.split("/");
  if (m.startsWith("@") && parts.length >= 2) return `${parts[0]}/${parts[1]}`;
  return parts[0] ?? m;
}


export function normalizeRelPath(path: string): string {
  const out: string[] = [];
  for (const part of path.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") { out.pop(); continue; }
    out.push(part);
  }
  return out.join("/");
}

const RESOLVE_SUFFIXES = [
  "", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".d.ts",
  "/index.ts", "/index.tsx", "/index.js", "/index.jsx",
];

export function resolveRelativeImport(
  fromFile: string,
  spec: string,
  known: ReadonlySet<string>,
): string | null {
  const dir = fromFile.split("/").slice(0, -1).join("/");
  const base = normalizeRelPath(dir ? `${dir}/${spec}` : spec);
  if (!base) return null;
  const candidates: string[] = [];
  const jsSwap = base.replace(/\.(js|jsx|mjs|cjs)$/i, "");
  for (const suffix of RESOLVE_SUFFIXES) {
    candidates.push(base + suffix);
    if (jsSwap !== base) candidates.push(jsSwap + suffix);
  }
  for (const candidate of candidates) {
    if (known.has(candidate)) return candidate;
  }
  return null;
}


export function parsePythonImports(source: string): { externals: string[]; relative: boolean } {
  const externals: string[] = [];
  let relative = false;
  for (const rawLine of source.split("\n")) {
    const line = rawLine.trim();
    let m = /^import\s+([A-Za-z_][\w.]*)/.exec(line);
    if (m) { externals.push((m[1] ?? "").split(".")[0] ?? ""); continue; }
    m = /^from\s+(\.*)([A-Za-z_][\w.]*)?\s+import\s+/.exec(line);
    if (m) {
      if (m[1]) relative = true;
      else if (m[2]) externals.push((m[2] ?? "").split(".")[0] ?? "");
    }
  }
  return { externals: externals.filter(Boolean), relative };
}


export function findModuleCycles(
  nodes: readonly string[],
  edges: ReadonlyMap<string, ReadonlySet<string>>,
): readonly (readonly string[])[] {
  let counter = 0;
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const sccs: string[][] = [];

  interface Frame { node: string; iter: Iterator<string>; }
  for (const start of nodes) {
    if (index.has(start)) continue;
    const frames: Frame[] = [];
    const open = (node: string): void => {
      index.set(node, counter);
      low.set(node, counter);
      counter += 1;
      stack.push(node);
      onStack.add(node);
      const targets = edges.get(node) ?? new Set<string>();
      frames.push({ node, iter: targets[Symbol.iterator]() });
    };
    open(start);
    while (frames.length) {
      const frame = frames[frames.length - 1]!;
      const next = frame.iter.next();
      if (!next.done) {
        const target = next.value;
        if (!index.has(target)) open(target);
        else if (onStack.has(target)) {
          low.set(frame.node, Math.min(low.get(frame.node)!, index.get(target)!));
        }
        continue;
      }
      frames.pop();
      const parent = frames[frames.length - 1];
      if (parent) low.set(parent.node, Math.min(low.get(parent.node)!, low.get(frame.node)!));
      if (low.get(frame.node) === index.get(frame.node)) {
        const scc: string[] = [];
        for (;;) {
          const popped = stack.pop()!;
          onStack.delete(popped);
          scc.push(popped);
          if (popped === frame.node) break;
        }
        if (scc.length >= 2) sccs.push(scc.sort());
      }
    }
  }
  return sccs.sort((a, b) => (a[0] ?? "").localeCompare(b[0] ?? ""));
}


const CONVENTIONAL_ENTRIES = [
  "src/index.ts", "src/index.tsx", "src/index.js", "index.ts", "index.js",
  "src/main.ts", "src/main.js", "main.py", "app.py", "src/cli.ts",
];

function packageEntryPoints(
  pkg: Record<string, unknown> | null | undefined,
  known: ReadonlySet<string>,
): ArchEntryPoint[] {
  if (!pkg) return [];
  const out: ArchEntryPoint[] = [];
  const norm = (value: unknown): string => normalizeRelPath(String(value ?? "").replace(/^\.\//, ""));
  const push = (file: string, reason: string): void => {
    if (file && known.has(file) && !out.some((e) => e.file === file)) out.push({ file, reason });
  };
  push(norm(pkg["main"]), "package.json main");
  const bin = pkg["bin"];
  if (typeof bin === "string") push(norm(bin), "package.json bin");
  else if (bin && typeof bin === "object") {
    for (const [name, value] of Object.entries(bin as Record<string, unknown>)) {
      push(norm(value), `package.json bin "${name}"`);
    }
  }
  const exportsField = pkg["exports"];
  if (typeof exportsField === "string") push(norm(exportsField), "package.json exports");
  else if (exportsField && typeof exportsField === "object") {
    const dot = (exportsField as Record<string, unknown>)["."];
    if (typeof dot === "string") push(norm(dot), "package.json exports \".\"");
  }
  return out;
}


export function buildArchitectureMap(
  files: readonly ArchSourceFile[],
  options: BuildArchitectureOptions = {},
): ArchitectureMap {
  const facts = files.flatMap((file) => {
    const found = archFileFacts(file.path, file.source);
    return found ? [found] : [];
  });
  return aggregateArchitecture(facts, new Set(files.map((f) => f.path)), options);
}

interface ArchImport {
  readonly module: string;
  readonly external: boolean;
}

interface ArchFileFacts {
  readonly path: string;
  readonly loc: number;
  readonly python: boolean;
  readonly isTest: boolean;
  readonly exports: number;
  readonly imports: readonly ArchImport[];
  readonly externals: readonly string[];
}

function archFileFacts(path: string, source: string): ArchFileFacts | undefined {
  if (!isArchSourceFile(path)) return undefined;
  const loc = source.length ? source.split("\n").length : 0;
  if (PY_EXT_RE.test(path)) {
    const isTest = /(^|\/)(test|tests)\//.test(path) || /_test\.py$/.test(path) || /(^|\/)test_[^/]*\.py$/.test(path);
    return { path, loc, python: true, isTest, exports: 0, imports: [], externals: [...parsePythonImports(source).externals] };
  }
  const parsed = parseSource(path, source);
  return {
    path, loc, python: false, isTest: parsed.isTest, exports: parsed.symbols.filter((s) => s.exported).length,
    imports: parsed.imports.map((imp) => ({ module: imp.module, external: imp.external })), externals: [],
  };
}

function aggregateArchitecture(
  files: readonly ArchFileFacts[],
  known: ReadonlySet<string>,
  options: BuildArchitectureOptions,
): ArchitectureMap {
  const depth = Math.max(1, options.moduleDepth ?? 2);
  const top = Math.max(3, options.top ?? 10);

  interface ModAcc { files: number; loc: number; exports: number; testFiles: number; }
  const modules = new Map<string, ModAcc>();
  const edgeCounts = new Map<string, number>();
  const externals = new Map<string, number>();
  const hotspots: ArchHotspot[] = [];
  let totalLoc = 0;

  const modOf = (path: string): string => moduleIdOf(path, depth);
  const bump = (path: string): ModAcc => {
    const id = modOf(path);
    let acc = modules.get(id);
    if (!acc) { acc = { files: 0, loc: 0, exports: 0, testFiles: 0 }; modules.set(id, acc); }
    return acc;
  };

  for (const file of files) {
    const loc = file.loc;
    totalLoc += loc;
    const acc = bump(file.path);
    acc.files += 1;
    acc.loc += loc;
    hotspots.push({ file: file.path, loc });

    if (file.python) {
      if (file.isTest) acc.testFiles += 1;
      for (const ext of file.externals) {
        externals.set(ext, (externals.get(ext) ?? 0) + 1);
      }
      continue;
    }

    const parsed = file;
    if (parsed.isTest) acc.testFiles += 1;
    acc.exports += parsed.exports;
    for (const imp of parsed.imports) {
      if (imp.external) {
        const name = externalPackageName(imp.module);
        if (name) externals.set(name, (externals.get(name) ?? 0) + 1);
        continue;
      }
      const target = resolveRelativeImport(file.path, imp.module, known);
      if (!target) continue;
      const fromMod = modOf(file.path);
      const toMod = modOf(target);
      if (fromMod === toMod) continue;
      const key = `${fromMod} ${toMod}`;
      edgeCounts.set(key, (edgeCounts.get(key) ?? 0) + 1);
    }
  }

  const dependencies: ArchDependency[] = [...edgeCounts.entries()]
    .map(([key, count]) => {
      const [from = "", to = ""] = key.split(" ");
      return { from, to, count };
    })
    .sort((a, b) => b.count - a.count || a.from.localeCompare(b.from));

  const adjacency = new Map<string, Set<string>>();
  for (const dep of dependencies) {
    let set = adjacency.get(dep.from);
    if (!set) { set = new Set(); adjacency.set(dep.from, set); }
    set.add(dep.to);
  }
  const cycles = findModuleCycles([...modules.keys()], adjacency);

  const entryPoints: ArchEntryPoint[] = packageEntryPoints(options.packageJson, known);
  for (const conventional of CONVENTIONAL_ENTRIES) {
    if (known.has(conventional) && !entryPoints.some((e) => e.file === conventional)) {
      entryPoints.push({ file: conventional, reason: "convenzione" });
    }
  }

  const moduleStats: ArchModuleStat[] = [...modules.entries()]
    .map(([id, acc]) => ({ id, ...acc }))
    .sort((a, b) => b.loc - a.loc || a.id.localeCompare(b.id));

  return {
    rootName: options.rootName ?? "",
    files: moduleStats.reduce((sum, m) => sum + m.files, 0),
    loc: totalLoc,
    modules: moduleStats,
    dependencies,
    cycles,
    entryPoints,
    hotspots: hotspots.sort((a, b) => b.loc - a.loc).slice(0, top),
    externals: [...externals.entries()]
      .map(([module, count]) => ({ module, count }))
      .sort((a, b) => b.count - a.count || a.module.localeCompare(b.module))
      .slice(0, top),
    truncated: options.truncated === true,
  };
}


export function renderArchitectureMap(map: ArchitectureMap, options: { readonly maxModules?: number } = {}): string {
  const maxModules = Math.max(5, options.maxModules ?? 24);
  const lines: string[] = [];
  const title = map.rootName ? `Architettura — ${map.rootName}` : "Architettura";
  lines.push(`# ${title}`);
  lines.push(
    `${map.files} file sorgente · ${map.loc.toLocaleString("it-IT")} LOC · ` +
    `${map.modules.length} moduli · ${map.dependencies.length} dipendenze interne` +
    (map.truncated ? " · SCAN PARZIALE (limite file raggiunto)" : ""),
  );

  lines.push("", "## Moduli (per LOC)");
  const deps = new Map<string, string[]>();
  for (const d of map.dependencies) {
    const list = deps.get(d.from) ?? [];
    list.push(d.to);
    deps.set(d.from, list);
  }
  for (const mod of map.modules.slice(0, maxModules)) {
    const to = (deps.get(mod.id) ?? []).slice(0, 6);
    lines.push(
      `- ${mod.id}: ${mod.files} file, ${mod.loc} LOC, ${mod.exports} export` +
      (mod.testFiles ? `, ${mod.testFiles} test` : "") +
      (to.length ? ` -> ${to.join(", ")}` : ""),
    );
  }
  if (map.modules.length > maxModules) lines.push(`- … altri ${map.modules.length - maxModules} moduli`);

  lines.push("", "## Cicli fra moduli");
  if (!map.cycles.length) lines.push("- nessun ciclo rilevato");
  for (const cycle of map.cycles) lines.push(`- CICLO: ${cycle.join(" <-> ")}`);

  lines.push("", "## Entry point");
  if (!map.entryPoints.length) lines.push("- nessuno riconosciuto");
  for (const entry of map.entryPoints) lines.push(`- ${entry.file} (${entry.reason})`);

  lines.push("", "## Hotspot (file piu' grandi)");
  for (const hot of map.hotspots) lines.push(`- ${hot.file} (${hot.loc} righe)`);

  if (map.externals.length) {
    lines.push("", "## Dipendenze esterne (per numero di import)");
    for (const ext of map.externals) lines.push(`- ${ext.module} (${ext.count})`);
  }
  return lines.join("\n");
}


const SCAN_IGNORE: ReadonlySet<string> = new Set([
  "node_modules", ".git", "dist", "build", ".next", ".turbo", ".cache",
  "coverage", ".venv", "venv", "__pycache__", "target", ".idea", ".vscode",
  "output", "tmp",
]);

export interface ScanArchitectureOptions {
  readonly fileVisible?: (path: string) => boolean;
  readonly moduleDepth?: number;
  readonly top?: number;
  readonly maxFiles?: number;
  readonly maxFileBytes?: number;
}

export function scanArchitectureMap(root: string, options: ScanArchitectureOptions = {}): ArchitectureMap {
  const maxFiles = Math.max(10, options.maxFiles ?? 4000);
  const maxBytes = Math.max(4096, options.maxFileBytes ?? 1024 * 1024);
  const facts: ArchFileFacts[] = [];
  const files: string[] = [];
  let truncated = false;

  const stack: string[] = [root];
  while (stack.length) {
    const dir = stack.pop()!;
    let entries: string[];
    try { entries = readdirSync(dir); } catch { continue; }
    for (const name of entries) {
      if (files.length >= maxFiles) { truncated = true; break; }
      const full = join(dir, name);
      if (options.fileVisible && !options.fileVisible(full)) continue;
      let stat;
      try { stat = statSync(full); } catch { continue; }
      if (stat.isDirectory()) {
        if (SCAN_IGNORE.has(name) || name.startsWith(".")) continue;
        stack.push(full);
        continue;
      }
      if (!stat.isFile() || !isArchSourceFile(name) || stat.size > maxBytes) continue;
      const path = relForward(root, full);
      const cached = cachedFacts(full, path, stat);
      if (cached === null) continue;
      files.push(path);
      if (cached) facts.push(cached);
    }
    if (truncated) break;
  }

  let packageJson: Record<string, unknown> | null = null;
  try {
    if (options.fileVisible && !options.fileVisible(join(root, "package.json"))) throw new Error("nascosto dall'host");
    const parsed = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      packageJson = parsed as Record<string, unknown>;
    }
  } catch { }

  const rootName = root.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? "";
  return aggregateArchitecture(facts, new Set(files), {
    rootName,
    truncated,
    ...(options.moduleDepth !== undefined ? { moduleDepth: options.moduleDepth } : {}),
    ...(options.top !== undefined ? { top: options.top } : {}),
    packageJson,
  });
}

interface CachedFacts {
  readonly mtimeMs: number;
  readonly ctimeMs: number;
  readonly size: number;
  readonly ino: number;
  readonly facts: ArchFileFacts | undefined;
}

const FACTS_LIMIT = 20_000;
const factsCache = new Map<string, CachedFacts>();

export function clearArchitectureCache(): void {
  factsCache.clear();
}

function cachedFacts(full: string, path: string, stat: Stats): ArchFileFacts | undefined | null {
  const key = `${full}\n${path}`;
  const hit = factsCache.get(key);
  if (hit && hit.mtimeMs === stat.mtimeMs && hit.ctimeMs === stat.ctimeMs && hit.size === stat.size && hit.ino === stat.ino) return hit.facts;
  let source: string;
  try { source = readFileSync(full, "utf8"); } catch { factsCache.delete(key); return null; }
  const facts = archFileFacts(path, source);
  factsCache.delete(key);
  factsCache.set(key, { mtimeMs: stat.mtimeMs, ctimeMs: stat.ctimeMs, size: stat.size, ino: stat.ino, facts });
  for (const oldest of factsCache.keys()) {
    if (factsCache.size <= FACTS_LIMIT) break;
    factsCache.delete(oldest);
  }
  return facts;
}

function relForward(root: string, abs: string): string {
  const rel = relative(root, abs);
  return (rel || abs).split(/[\\/]/).join("/");
}
