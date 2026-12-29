import {
  type CodeEdge,
  type CodeEvent,
  type CodeFileSnapshot,
  type CodeImport,
  type CodeSymbol,
  type FeatureArea,
  type TestMapping,
  featureAreaOf,
} from "./code-graph-types.js";
import { type CodeEventSink, limitCodeEvents } from "./code-events.js";
import { isTestFile, parseSource, publicApiOf } from "./code-parser.js";
import { cleanRelPath } from "../core/path-inside.js";

interface FileState {
  readonly file: string;
  readonly symbols: ReadonlyMap<string, CodeSymbol>;
  readonly imports: readonly CodeImport[];
  readonly api: readonly string[];
  readonly isTest: boolean;
}

export type SourceReader = (file: string) => string | null;

export interface CodeGraphMemoryOptions {
  readonly sink?: CodeEventSink;
  readonly reader?: SourceReader;
  readonly now?: () => number;
  readonly maxEventsPerIndex?: number;
}

export interface IndexFileOptions {
  readonly digest?: string;
}

export class CodeGraphMemory {
  private readonly files = new Map<string, FileState>();
  private readonly sink: CodeEventSink | null;
  private readonly reader: SourceReader | null;
  private readonly clock: () => number;
  private readonly maxEventsPerIndex: number;

  constructor(opts: CodeGraphMemoryOptions = {}) {
    this.sink = opts.sink ?? null;
    this.reader = opts.reader ?? null;
    this.clock = opts.now ?? (() => Date.now());
    this.maxEventsPerIndex = opts.maxEventsPerIndex ?? Number.POSITIVE_INFINITY;
  }


  indexFile(file: string, source: string, opts: IndexFileOptions = {}): readonly CodeEvent[] {
    const norm = cleanRelPath(file);
    const parsed = parseSource(norm, source);
    const prev = this.files.get(norm) ?? this.restoredState(norm);
    const at = this.clock();
    const area = featureAreaOf(norm);
    const events: CodeEvent[] = [];

    const next: FileState = {
      file: norm,
      symbols: new Map(parsed.symbols.map((s) => [s.id, s])),
      imports: parsed.imports,
      api: publicApiOf(parsed),
      isTest: parsed.isTest,
    };

    events.push({
      type: "code.file.touched",
      file: norm,
      area,
      at,
      ...(opts.digest ? { digest: opts.digest } : {}),
    });

    const prevSymbols = prev?.symbols ?? new Map<string, CodeSymbol>();
    for (const [id, sym] of next.symbols) {
      const before = prevSymbols.get(id);
      if (!before) {
        events.push({ type: "code.symbol.changed", file: norm, symbol: sym, change: "added", area, at });
        if (sym.exported && sym.signature) {
          events.push({ type: "code.contract.changed", file: norm, symbol: sym, area, at });
        }
      } else if (before.signature !== sym.signature || before.exported !== sym.exported) {
        events.push({ type: "code.symbol.changed", file: norm, symbol: sym, change: "modified", area, at });
        if (sym.exported && before.signature !== sym.signature) {
          events.push({
            type: "code.contract.changed",
            file: norm,
            symbol: sym,
            previousSignature: before.signature,
            area,
            at,
          });
        }
      }
    }
    for (const [id, before] of prevSymbols) {
      if (!next.symbols.has(id)) {
        events.push({ type: "code.symbol.changed", file: norm, symbol: before, change: "removed", area, at });
      }
    }

    const prevModules = new Set((prev?.imports ?? []).map((i) => i.module));
    for (const imp of next.imports) {
      if (!prevModules.has(imp.module)) {
        events.push({ type: "code.import.added", file: norm, import: imp, area, at });
      }
    }

    const beforeApi = new Set(prev?.api ?? []);
    const afterApi = new Set(next.api);
    const apiAdded = [...afterApi].filter((n) => !beforeApi.has(n));
    const apiRemoved = [...beforeApi].filter((n) => !afterApi.has(n));
    if (prev && (apiAdded.length || apiRemoved.length)) {
      events.push({ type: "code.api.changed", file: norm, apiAdded, apiRemoved, area, at });
    } else if (!prev && afterApi.size > 0) {
      events.push({ type: "code.api.changed", file: norm, apiAdded: [...afterApi], apiRemoved: [], area, at });
    }

    this.files.set(norm, next);
    const emitted = limitCodeEvents(events, this.maxEventsPerIndex);
    this.emitAll(emitted);
    return emitted;
  }

  private restoredState(norm: string): FileState | undefined {
    let snapshot: CodeFileSnapshot | null = null;
    try {
      snapshot = this.sink?.snapshotOf?.(norm) ?? null;
    } catch {
      return undefined;
    }
    if (!snapshot) return undefined;
    return {
      file: norm,
      symbols: new Map(snapshot.symbols.map((s) => [s.id, s])),
      imports: snapshot.imports,
      api: [...new Set(snapshot.symbols.filter((s) => s.exported).map((s) => s.name))],
      isTest: isTestFile(norm),
    };
  }

  indexFromDisk(file: string): readonly CodeEvent[] {
    if (!this.reader) return [];
    const src = this.reader(cleanRelPath(file));
    if (src == null) return [];
    return this.indexFile(file, src);
  }

  removeFile(file: string): readonly CodeEvent[] {
    const norm = cleanRelPath(file);
    const prev = this.files.get(norm);
    if (!prev) return [];
    const at = this.clock();
    const area = featureAreaOf(norm);
    const events: CodeEvent[] = [];
    for (const sym of prev.symbols.values()) {
      events.push({ type: "code.symbol.changed", file: norm, symbol: sym, change: "removed", area, at });
    }
    if (prev.api.length) {
      events.push({ type: "code.api.changed", file: norm, apiAdded: [], apiRemoved: [...prev.api], area, at });
    }
    this.files.delete(norm);
    this.emitAll(events);
    return events;
  }

  private emitAll(events: readonly CodeEvent[]): void {
    if (!this.sink || !events.length) return;
    if (this.sink.emitBatch) {
      try {
        this.sink.emitBatch(events);
      } catch {
      }
      return;
    }
    for (const e of events) {
      try {
        this.sink.emit(e);
      } catch {
      }
    }
  }


  recordTestResult(
    testFile: string,
    passed: boolean,
    opts: { readonly message?: string; readonly covers?: readonly string[] } = {},
  ): CodeEvent {
    const norm = cleanRelPath(testFile);
    const at = this.clock();
    const covers = opts.covers ?? this.coveredBy(norm);
    const area = featureAreaOf(norm);
    const event: CodeEvent = passed
      ? { type: "code.test.passed", file: norm, testFile: norm, covers, area, at }
      : { type: "code.test.failed", file: norm, testFile: norm, covers, message: opts.message ?? "", area, at };
    this.emitAll([event]);
    return event;
  }


  symbols(): readonly CodeSymbol[] {
    const out: CodeSymbol[] = [];
    for (const fs of this.files.values()) out.push(...fs.symbols.values());
    return out.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
  }

  symbol(id: string): CodeSymbol | null {
    for (const fs of this.files.values()) {
      const s = fs.symbols.get(id);
      if (s) return s;
    }
    return null;
  }

  symbolsOf(file: string): readonly CodeSymbol[] {
    const fs = this.files.get(cleanRelPath(file));
    return fs ? [...fs.symbols.values()] : [];
  }

  apiOf(file: string): readonly string[] {
    return this.files.get(cleanRelPath(file))?.api ?? [];
  }

  importsOf(file: string): readonly CodeImport[] {
    return this.files.get(cleanRelPath(file))?.imports ?? [];
  }

  indexedFiles(): readonly string[] {
    return [...this.files.keys()].sort();
  }

  dependencyGraph(): readonly CodeEdge[] {
    const out: CodeEdge[] = [];
    const seen = new Set<string>();
    for (const fs of this.files.values()) {
      for (const imp of fs.imports) {
        if (imp.external) continue;
        const to = this.resolveImport(fs.file, imp.module);
        if (!to) continue;
        const key = `${fs.file}->${to}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ from: fs.file, to });
      }
    }
    return out;
  }

  dependents(file: string): readonly string[] {
    const target = cleanRelPath(file);
    const out = new Set<string>();
    for (const e of this.dependencyGraph()) {
      if (e.to === target) out.add(e.from);
    }
    return [...out].sort();
  }

  testMappings(): readonly TestMapping[] {
    const out: TestMapping[] = [];
    for (const fs of this.files.values()) {
      if (!fs.isTest) continue;
      out.push(this.mappingFor(fs));
    }
    return out.sort((a, b) => a.testFile.localeCompare(b.testFile));
  }

  coveredBy(testFile: string): readonly string[] {
    const fs = this.files.get(cleanRelPath(testFile));
    if (!fs || !fs.isTest) return [];
    return this.mappingFor(fs).covers;
  }

  testsFor(sourceFile: string): readonly string[] {
    const target = cleanRelPath(sourceFile);
    const out = new Set<string>();
    for (const m of this.testMappings()) {
      if (m.covers.includes(target)) out.add(m.testFile);
    }
    return [...out].sort();
  }

  private mappingFor(fs: FileState): TestMapping {
    const covers = new Set<string>();
    const symbols = new Set<string>();
    for (const imp of fs.imports) {
      if (imp.external) continue;
      const to = this.resolveImport(fs.file, imp.module);
      if (!to) continue;
      covers.add(to);
      const api = new Set(this.apiOf(to));
      for (const name of imp.names) {
        if (api.has(name)) symbols.add(`${to}#${name}`);
      }
    }
    return { testFile: fs.file, covers: [...covers].sort(), symbols: [...symbols].sort() };
  }

  featureAreas(): readonly FeatureArea[] {
    const byArea = new Map<string, string[]>();
    for (const file of this.files.keys()) {
      const id = featureAreaOf(file);
      const list = byArea.get(id) ?? [];
      list.push(file);
      byArea.set(id, list);
    }
    return [...byArea.entries()]
      .map(([id, files]) => ({ id, label: id, files: files.sort() }))
      .sort((a, b) => a.id.localeCompare(b.id));
  }

  private resolveImport(fromFile: string, module: string): string | null {
    if (module.startsWith(".")) {
      const baseDir = dirOf(fromFile);
      const raw = joinPath(baseDir, module);
      return this.matchIndexed(raw);
    }
    return null;
  }

  private matchIndexed(rawNoExt: string): string | null {
    const candidates: string[] = [];
    const base = rawNoExt.replace(/\.[cm]?[jt]sx?$/, "");
    const exts = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"];
    for (const ext of exts) candidates.push(base + ext);
    for (const ext of exts) candidates.push(joinPath(rawNoExt, "index" + ext));
    candidates.unshift(rawNoExt);
    for (const c of candidates) {
      const n = cleanRelPath(c);
      if (this.files.has(n)) return n;
    }
    return null;
  }
}


function dirOf(file: string): string {
  const norm = cleanRelPath(file);
  const i = norm.lastIndexOf("/");
  return i < 0 ? "" : norm.slice(0, i);
}

function joinPath(base: string, rel: string): string {
  const parts = (base ? base.split("/") : []).filter(Boolean);
  for (const seg of cleanRelPath(rel).split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") parts.pop();
    else parts.push(seg);
  }
  return parts.join("/");
}
