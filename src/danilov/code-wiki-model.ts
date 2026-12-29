import type { CodeHistory } from "./code-wiki-history.js";
import { parseSource, isTestFile } from "./code-parser.js";
import { resolveRelativeImport } from "./architecture-map.js";
import { maskStringsAndComments } from "./code-wiki-mask.js";
import { isPythonFile, isPythonTest, parsePythonFile, pythonModuleIndex, resolvePythonImport } from "./code-wiki-python.js";
import type { CodeSymbol } from "./code-graph-types.js";
import { genericIndex, parseGeneric, resolveGenericImport } from "./code-wiki-generic.js";
import { planFor, rebaseReadConfig, type ReadConfig, type ReadPlan } from "./code-wiki-read.js";

export type CodeNodeKind = "module" | "file" | "symbol";
export type CodeEdgeKind = "contains" | "imports" | "tests";

export interface CodeMapNode {
  readonly id: string;
  readonly kind: CodeNodeKind;
  readonly label: string;
  readonly file?: string;
  readonly line?: number;
  readonly signature?: string;
  readonly symbolKind?: string;
  readonly exported?: boolean;
  readonly test?: boolean;
}

export interface CodeMapEdge {
  readonly from: string;
  readonly to: string;
  readonly kind: CodeEdgeKind;
}

export interface WikiNote {
  readonly id: string;
  readonly title: string;
  readonly body: string;
  readonly anchors: readonly string[];
  readonly links: readonly string[];
  readonly tags: readonly string[];
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface FileStamp {
  readonly mtime: number;
  readonly size: number;
}

export type SymbolMode = "exported" | "all";

export interface CodeWikiState {
  readonly version: 2;
  readonly name: string;
  readonly base: string;
  readonly roots: readonly string[];
  readonly revision: number;
  readonly builtAt: number;
  readonly queries: readonly string[];
  readonly truncated: boolean;
  readonly nodes: readonly CodeMapNode[];
  readonly edges: readonly CodeMapEdge[];
  readonly notes: readonly WikiNote[];
  readonly read?: ReadConfig;
  readonly stamps?: Readonly<Record<string, FileStamp>>;
  readonly symbols?: SymbolMode;
  readonly refreshedAt?: number;
  readonly history?: CodeHistory;
}

export interface SourceFile { readonly path: string; readonly source: string; readonly stamp?: FileStamp }

export interface BuildOptions {
  readonly query?: string;
  readonly knownFiles?: ReadonlySet<string>;
  readonly symbols?: SymbolMode;
  readonly plan?: ReadPlan;
}

export interface CodeMapBuild {
  readonly nodes: readonly CodeMapNode[];
  readonly edges: readonly CodeMapEdge[];
  readonly matched: number;
}

export class CodeWikiError extends Error {}

export function emptyState(name: string, base: string, now: number): CodeWikiState {
  return { version: 2, name, base, roots: [], revision: 0, builtAt: now, queries: [], truncated: false, nodes: [], edges: [], notes: [] };
}

interface ParsedUnit {
  readonly file: string;
  readonly symbols: readonly CodeSymbol[];
  readonly names: readonly string[];
  readonly targets: readonly string[];
  readonly isTest: boolean;
}

function isTestPath(file: string, plan: ReadPlan): boolean {
  const lang = plan.languageOf(file);
  if (lang?.spec.parser === "python" || !lang && isPythonFile(file)) return isPythonTest(file);
  if (lang?.spec.parser === "ts" || !lang) return isTestFile(file);
  return plan.isTest(file);
}

function parseUnits(files: readonly SourceFile[], known: ReadonlySet<string>, plan: ReadPlan): ParsedUnit[] {
  const py = pythonModuleIndex(known);
  const generic = genericIndex(known);
  return files.map((file): ParsedUnit => {
    const lang = plan.languageOf(file.path);
    if (lang === null) return { file: file.path, symbols: [], names: [], targets: [], isTest: isTestFile(file.path) };
    if (lang && !lang.spec.parser) {
      const parsed = parseGeneric(lang, file.path, file.source);
      return { file: file.path, symbols: parsed.symbols, isTest: parsed.isTest,
        names: parsed.imports.flatMap((imp) => imp.spec.split(/::|\\|[./{},\s]+/).filter(Boolean)),
        targets: [...new Set(parsed.imports.flatMap((imp) => resolveGenericImport(lang, file.path, imp, generic)))] };
    }
    if (lang?.spec.parser === "python" || !lang && isPythonFile(file.path)) {
      const parsed = parsePythonFile(file.path, file.source);
      return { file: file.path, symbols: parsed.symbols, isTest: parsed.isTest,
        names: parsed.imports.flatMap((imp) => [...imp.names, ...imp.module.split(".")]),
        targets: [...new Set(parsed.imports.flatMap((imp) => resolvePythonImport(file.path, imp, py)))] };
    }
    const parsed = parseSource(file.path, maskStringsAndComments(file.source));
    const targets = parsed.imports.filter((imp) => !imp.external)
      .map((imp) => resolveRelativeImport(file.path, imp.module, known)).filter((target): target is string => !!target && target !== file.path);
    return { file: file.path, symbols: parsed.symbols, isTest: parsed.isTest, names: parsed.imports.flatMap((imp) => imp.names), targets: [...new Set(targets)] };
  });
}


export function wikiQueryTerms(query: string): string[] {
  return [...new Set(query.toLowerCase().split(/[^a-z0-9_$./-]+/).filter((term) => term.length >= 3))];
}

function moduleOf(path: string): string {
  const dir = path.split("/").slice(0, -1).join("/");
  return `mod:${dir || "."}`;
}

export function buildCodeMap(files: readonly SourceFile[], options: BuildOptions = {}): CodeMapBuild {
  const extra = options.knownFiles ?? new Set<string>();
  const known = new Set([...extra, ...files.map((file) => file.path)]);
  const plan = options.plan ?? planFor(undefined);
  const parsed = parseUnits(files, known, plan);
  const fileEdges: CodeMapEdge[] = [];
  const seenEdge = new Set<string>();
  for (const item of parsed) {
    for (const target of item.targets) {
      const kind: CodeEdgeKind = item.isTest && !isTestPath(target, plan) ? "tests" : "imports";
      const key = `${item.file}>${target}>${kind}`;
      if (seenEdge.has(key)) continue;
      seenEdge.add(key);
      fileEdges.push({ from: item.file, to: target, kind });
    }
  }

  const terms = wikiQueryTerms(options.query ?? "");
  let selected: Set<string>;
  let matched = parsed.length;
  if (terms.length) {
    const hits = new Set(parsed.filter((item) => {
      const hay = [item.file, ...item.symbols.map((symbol) => symbol.name), ...item.names].join(" ").toLowerCase();
      return terms.some((term) => hay.includes(term));
    }).map((item) => item.file));
    matched = hits.size;
    selected = new Set(hits);
    for (const edge of fileEdges) {
      if (hits.has(edge.from)) selected.add(edge.to);
      if (hits.has(edge.to)) selected.add(edge.from);
    }
  } else {
    selected = new Set(parsed.map((item) => item.file));
  }

  const nodes: CodeMapNode[] = [];
  const edges: CodeMapEdge[] = [];
  const modules = new Set<string>();
  const allSymbols = options.symbols === "all";
  for (const item of parsed) {
    if (!selected.has(item.file)) continue;
    const mod = moduleOf(item.file);
    if (!modules.has(mod)) {
      modules.add(mod);
      nodes.push({ id: mod, kind: "module", label: mod.slice(4) });
    }
    nodes.push({ id: item.file, kind: "file", label: item.file.split("/").pop() ?? item.file, file: item.file, ...(item.isTest ? { test: true } : {}) });
    edges.push({ from: mod, to: item.file, kind: "contains" });
    for (const symbol of item.symbols) {
      if (!allSymbols && !symbol.exported) continue;
      nodes.push({
        id: symbol.id, kind: "symbol", label: symbol.name, file: item.file, line: symbol.line,
        signature: symbol.signature, symbolKind: symbol.kind, exported: symbol.exported,
      });
      edges.push({ from: item.file, to: symbol.id, kind: "contains" });
    }
  }
  for (const edge of fileEdges) if (selected.has(edge.from) && (selected.has(edge.to) || extra.has(edge.to))) edges.push(edge);
  return { nodes, edges, matched };
}

export function underRoot(file: string, root: string): boolean {
  return !root || file === root || file.startsWith(`${root}/`);
}

export interface ApplyOptions {
  readonly root: string;
  readonly merge: boolean;
  readonly query: string;
  readonly truncated: boolean;
  readonly now: number;
  readonly stamps?: Readonly<Record<string, FileStamp>>;
  readonly symbols?: SymbolMode;
  readonly refresh?: boolean;
}

export function stampsOf(files: readonly SourceFile[]): Record<string, FileStamp> {
  return Object.fromEntries(files.flatMap((file) => file.stamp ? [[file.path, file.stamp]] : []));
}

function keptStamps(state: CodeWikiState, keep: (file: string) => boolean): Record<string, FileStamp> {
  return Object.fromEntries(Object.entries(state.stamps ?? {}).filter(([file]) => keep(file)));
}

export function applyBuild(state: CodeWikiState, build: CodeMapBuild, opts: ApplyOptions): CodeWikiState {
  const rebuilt = new Set(build.nodes.filter((node) => node.kind === "file").map((node) => node.id));
  const dropped = (node: CodeMapNode) => !!node.file && (rebuilt.has(node.file) || !opts.merge && underRoot(node.file, opts.root));
  const byId = new Map(state.nodes.filter((node) => node.kind !== "module" && !dropped(node)).map((node) => [node.id, node]));
  for (const node of build.nodes) if (node.kind !== "module") byId.set(node.id, node);
  const modules = new Map([...state.nodes, ...build.nodes].filter((node) => node.kind === "module").map((node) => [node.id, node]));
  for (const node of [...byId.values()]) {
    if (node.kind !== "file") continue;
    const mod = moduleOf(node.id);
    if (!byId.has(mod)) byId.set(mod, modules.get(mod) ?? { id: mod, kind: "module", label: mod.slice(4) });
  }
  const keyed = new Map<string, CodeMapEdge>();
  const stale = (edge: CodeMapEdge) => rebuilt.has(edge.from) || edge.kind === "contains" && rebuilt.has(edge.to);
  for (const edge of [...state.edges.filter((edge) => !stale(edge)), ...build.edges]) {
    if (byId.has(edge.from) && byId.has(edge.to)) keyed.set(`${edge.from}>${edge.to}>${edge.kind}`, edge);
  }
  const stamps = keptStamps(state, (file) => byId.has(file) && !rebuilt.has(file));
  for (const file of rebuilt) { const stamp = opts.stamps?.[file]; if (stamp) stamps[file] = stamp; }
  const symbols = opts.symbols ?? state.symbols;
  const graph = { nodes: [...byId.values()], edges: [...keyed.values()], stamps, ...(symbols ? { symbols } : {}) };
  if (opts.refresh) return { ...state, ...graph, revision: state.revision + 1, refreshedAt: opts.now };
  const label = opts.root || ".";
  const entry = `${label}: ${opts.query || "(tutto)"}`;
  const queries = [...new Set([...state.queries.filter((query) => opts.merge || !query.startsWith(`${label}: `)), entry])];
  const { refreshedAt: _refreshed, ...rest } = state;
  return {
    ...rest, ...graph, revision: state.revision + 1, builtAt: opts.now, queries, roots: addRoot(state.roots, opts.root),
    truncated: opts.truncated || state.truncated && opts.merge,
  };
}

export function removeFiles(state: CodeWikiState, files: ReadonlySet<string>, now: number): CodeWikiState {
  if (!files.size) return state;
  const kept = state.nodes.filter((node) => node.kind !== "module" && !(node.file && files.has(node.file)));
  const byId = new Map(kept.map((node) => [node.id, node]));
  for (const node of state.nodes) {
    if (node.kind === "module" && kept.some((item) => item.kind === "file" && moduleOf(item.id) === node.id)) byId.set(node.id, node);
  }
  return {
    ...state, revision: state.revision + 1, refreshedAt: now, nodes: [...byId.values()],
    edges: state.edges.filter((edge) => byId.has(edge.from) && byId.has(edge.to)),
    stamps: keptStamps(state, (file) => !files.has(file)),
  };
}

export function addRoot(roots: readonly string[], root: string): readonly string[] {
  if (roots.some((existing) => underRoot(root, existing))) return roots;
  return [...roots.filter((existing) => !underRoot(existing, root)), root].sort();
}

export function removeRoot(state: CodeWikiState, root: string): CodeWikiState | undefined {
  if (!state.roots.includes(root)) return undefined;
  const inside = (id: string) => {
    const node = state.nodes.find((item) => item.id === id);
    return node?.file ? underRoot(node.file, root) : node?.kind === "module" && underRoot(id.slice(4) === "." ? "" : id.slice(4), root) && !!root;
  };
  const gone = new Set(state.nodes.filter((node) => inside(node.id)).map((node) => node.id));
  return {
    ...state, revision: state.revision + 1, roots: state.roots.filter((item) => item !== root),
    stamps: keptStamps(state, (file) => !underRoot(file, root)),
    queries: state.queries.filter((query) => !query.startsWith(`${root || "."}: `)),
    nodes: state.nodes.filter((node) => !gone.has(node.id)),
    edges: state.edges.filter((edge) => !gone.has(edge.from) && !gone.has(edge.to)),
  };
}

export function rebaseState(state: CodeWikiState, base: string, prefix: string): CodeWikiState {
  if (!prefix) return { ...state, base };
  const join = (path: string) => path ? `${prefix}/${path}` : prefix;
  const read = rebaseReadConfig(state.read, prefix);
  const move = (id: string): string => {
    if (id.startsWith("wiki:")) return id;
    if (id.startsWith("mod:")) return `mod:${join(id.slice(4) === "." ? "" : id.slice(4))}`;
    return join(id);
  };
  return {
    ...state, base, revision: state.revision + 1, ...(read ? { read } : {}),
    ...(state.stamps ? { stamps: Object.fromEntries(Object.entries(state.stamps).map(([file, stamp]) => [join(file), stamp])) } : {}),
    roots: state.roots.map(join),
    queries: state.queries.map((query) => { const at = query.indexOf(": "); return at < 0 ? query : `${join(query.slice(0, at) === "." ? "" : query.slice(0, at))}${query.slice(at)}`; }),
    nodes: state.nodes.map((node) => ({
      ...node, id: move(node.id), ...(node.file ? { file: join(node.file) } : {}),
      ...(node.kind === "module" ? { label: move(node.id).slice(4) } : {}),
    })),
    edges: state.edges.map((edge) => ({ ...edge, from: move(edge.from), to: move(edge.to) })),
    notes: state.notes.map((note) => ({ ...note, anchors: note.anchors.map(move), links: note.links.map(move) })),
  };
}


export interface NoteInput {
  readonly id?: string;
  readonly title?: string;
  readonly body?: string;
  readonly anchors?: readonly string[];
  readonly links?: readonly string[];
  readonly tags?: readonly string[];
}

export function slugify(text: string): string {
  return text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
}

function noteId(raw: string): string {
  const slug = slugify(raw.replace(/^wiki:/, ""));
  if (!slug) throw new CodeWikiError("id o titolo della nota non valido");
  return `wiki:${slug}`;
}

const uniqueTrimmed = (values: readonly string[]) => [...new Set(values.map((value) => value.trim()).filter(Boolean))];

export function upsertNote(state: CodeWikiState, input: NoteInput, now: number): { state: CodeWikiState; note: WikiNote; created: boolean } {
  const id = noteId(input.id ?? input.title ?? "");
  const old = state.notes.find((note) => note.id === id);
  const title = (input.title ?? old?.title ?? "").trim();
  const body = (input.body ?? old?.body ?? "").trim();
  if (!title) throw new CodeWikiError("serve un titolo per la nota");
  if (!body) throw new CodeWikiError("serve il corpo della nota");
  const anchors = uniqueTrimmed(input.anchors ?? old?.anchors ?? []);
  if (!anchors.length) throw new CodeWikiError("serve almeno un'ancora: id di un file, simbolo, modulo o nota della mappa");
  const known = new Set([...state.nodes.map((node) => node.id), ...state.notes.map((note) => note.id)]);
  const missing = anchors.filter((anchor) => !known.has(anchor) && anchor !== id);
  if (missing.length) throw new CodeWikiError(`ancore non presenti nella mappa: ${missing.join(", ")} (cerca l'id con action=search o allarga la mappa con action=build merge=true)`);
  const note: WikiNote = {
    id, title, body, anchors,
    links: uniqueTrimmed(input.links ?? old?.links ?? []).filter((link) => link !== id),
    tags: uniqueTrimmed((input.tags ?? old?.tags ?? []).map((tag) => tag.toLowerCase())),
    createdAt: old?.createdAt ?? now, updatedAt: now,
  };
  const notes = old ? state.notes.map((item) => item.id === id ? note : item) : [...state.notes, note];
  return { state: { ...state, revision: state.revision + 1, notes }, note, created: !old };
}

export function removeNote(state: CodeWikiState, id: string): CodeWikiState | undefined {
  const target = id.startsWith("wiki:") ? id : noteId(id);
  if (!state.notes.some((note) => note.id === target)) return undefined;
  return { ...state, revision: state.revision + 1, notes: state.notes.filter((note) => note.id !== target) };
}

export function orphanNotes(state: CodeWikiState): readonly WikiNote[] {
  const known = new Set([...state.nodes.map((node) => node.id), ...state.notes.map((note) => note.id)]);
  return state.notes.filter((note) => note.anchors.every((anchor) => !known.has(anchor)));
}
