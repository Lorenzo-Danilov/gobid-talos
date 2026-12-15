import type {
  CodeEvent,
  CodeFileSnapshot,
  CodeImport,
  CodeSymbol,
  SymbolKind,
} from "./code-graph-types.js";
import type { MemoryEvent, MemoryLink } from "./memory-store.js";

export type IndexedCodeEvent = Pick<MemoryEvent, "id" | "type" | "domain" | "createdAt" | "payload" | "body">;

type RelatedRel = "same-symbol" | "imports" | "covers" | "same-file";

interface Ranked {
  readonly id: string;
  readonly createdAt: number;
}

interface Related {
  readonly entry: Ranked;
  readonly rel: RelatedRel;
  readonly score: number;
}

interface SymbolRecord {
  readonly signature: string;
  readonly exported: boolean;
  readonly origin: IndexedCodeEvent;
}

interface FileKeys {
  readonly file: string;
  readonly stem: string;
}

interface FileRecord {
  readonly symbols: Map<string, SymbolRecord>;
  readonly contracts: Map<string, string>;
  readonly imports: Map<string, IndexedCodeEvent>;
  readonly api: Set<string>;
  digest: string;
}

const MAX_RELATED = 8;
const SYMBOL_KINDS = new Set<string>([
  "function", "class", "interface", "type", "enum", "const", "variable", "method", "unknown",
]);

export class CodeEventIndex {
  private source: readonly MemoryEvent[] | null = null;
  private consumed = 0;
  private readonly byFile = new Map<string, Ranked[]>();
  private readonly byStem = new Map<string, Ranked[]>();
  private readonly bySymbol = new Map<string, Ranked[]>();
  private readonly files = new Map<string, FileRecord>();
  private readonly keys = new Map<string, FileKeys>();

  sync(events: readonly MemoryEvent[]): void {
    if (events !== this.source || events.length < this.consumed) {
      this.reset();
      this.source = events;
    }
    for (let i = this.consumed; i < events.length; i++) this.ingest(events[i]!);
    this.consumed = events.length;
  }

  ingest(event: IndexedCodeEvent): void {
    if (event.domain !== "code") return;
    const rawFile = stringOrEmpty(event.payload["file"]);
    if (!rawFile) return;
    const { file, stem } = this.keysOf(rawFile);
    const symbol = stringOrEmpty(event.payload["symbol"]);
    const ranked: Ranked = { id: event.id, createdAt: event.createdAt };
    rank(this.byFile, file, ranked);
    rank(this.byStem, stem, ranked);
    if (symbol) rank(this.bySymbol, symbol, ranked);
    this.apply(file, symbol, event);
  }

  isRedundant(event: CodeEvent): boolean {
    const record = this.files.get(normalizePath(event.file));
    switch (event.type) {
      case "code.symbol.changed": {
        if (!event.symbol) return false;
        const known = record?.symbols.get(event.symbol.id);
        if (event.change === "removed") return !known;
        return !!known && known.signature === event.symbol.signature && known.exported === event.symbol.exported;
      }
      case "code.contract.changed":
        return !!event.symbol && record?.contracts.get(event.symbol.id) === event.symbol.signature;
      case "code.import.added":
        return !!event.import && !!record?.imports.has(event.import.module);
      case "code.api.changed":
        return !!record
          && (event.apiAdded ?? []).every((name) => record.api.has(name))
          && (event.apiRemoved ?? []).every((name) => !record.api.has(name));
      case "code.file.touched":
        return !!event.digest && record?.digest === event.digest;
      default:
        return false;
    }
  }

  linksFor(event: CodeEvent): readonly MemoryLink[] {
    const picked = new Map<string, Related>();
    const take = (bucket: readonly Ranked[] | undefined, rel: RelatedRel, score: number): void => {
      for (const entry of bucket ?? []) {
        if (!picked.has(entry.id)) picked.set(entry.id, { entry, rel, score });
      }
    };
    if (event.symbol?.id) take(this.bySymbol.get(event.symbol.id), "same-symbol", 4);
    for (const covered of event.covers ?? []) take(this.byFile.get(normalizePath(covered)), "covers", 3);
    if (event.import && !event.import.external) {
      const stem = importStem(event.file, event.import.module);
      if (stem) take(this.byStem.get(stem), "imports", 3);
    }
    take(this.byFile.get(normalizePath(event.file)), "same-file", 2);
    return [...picked.values()]
      .sort((a, b) => b.score - a.score || compareRanked(a.entry, b.entry))
      .slice(0, MAX_RELATED)
      .map((item) => ({ rel: item.rel, target: item.entry.id, domain: "code" }));
  }

  snapshotOf(file: string): CodeFileSnapshot | null {
    const norm = normalizePath(file);
    const record = this.files.get(norm);
    if (!record || (record.symbols.size === 0 && record.imports.size === 0)) return null;
    return {
      symbols: [...record.symbols].map(([id, state]) => symbolFrom(norm, id, state)),
      imports: [...record.imports].map(([module, origin]) => importFrom(norm, module, origin)),
      digest: record.digest,
    };
  }

  digestOf(file: string): string {
    return this.files.get(normalizePath(file))?.digest ?? "";
  }

  private reset(): void {
    this.source = null;
    this.consumed = 0;
    this.byFile.clear();
    this.byStem.clear();
    this.bySymbol.clear();
    this.files.clear();
    this.keys.clear();
  }

  private keysOf(rawFile: string): FileKeys {
    const known = this.keys.get(rawFile);
    if (known) return known;
    const file = normalizePath(rawFile);
    const created: FileKeys = { file, stem: fileStem(file) };
    this.keys.set(rawFile, created);
    return created;
  }

  private record(file: string): FileRecord {
    const current = this.files.get(file);
    if (current) return current;
    const created: FileRecord = {
      symbols: new Map(),
      contracts: new Map(),
      imports: new Map(),
      api: new Set(),
      digest: "",
    };
    this.files.set(file, created);
    return created;
  }

  private apply(file: string, symbol: string, event: IndexedCodeEvent): void {
    const record = this.record(file);
    switch (event.type) {
      case "code.symbol.changed":
        if (!symbol) return;
        if (event.payload["change"] === "removed") {
          record.symbols.delete(symbol);
          record.contracts.delete(symbol);
          return;
        }
        record.symbols.set(symbol, {
          signature: stringOrEmpty(event.payload["signature"]),
          exported: event.payload["exported"] === true,
          origin: event,
        });
        return;
      case "code.contract.changed":
        if (symbol) record.contracts.set(symbol, stringOrEmpty(event.payload["signature"]));
        return;
      case "code.import.added": {
        const module = stringOrEmpty(event.payload["import"]);
        if (module) record.imports.set(module, event);
        return;
      }
      case "code.api.changed":
        for (const name of bodyList(event.body, "api_aggiunta")) record.api.add(name);
        for (const name of bodyList(event.body, "api_rimossa")) record.api.delete(name);
        return;
      case "code.file.touched":
        record.digest = stringOrEmpty(event.payload["digest"]);
        return;
    }
  }
}

function rank(buckets: Map<string, Ranked[]>, key: string, entry: Ranked): void {
  const bucket = buckets.get(key);
  if (!bucket) {
    buckets.set(key, [entry]);
    return;
  }
  if (bucket.length >= MAX_RELATED && compareRanked(entry, bucket[bucket.length - 1]!) >= 0) return;
  if (bucket.some((known) => known.id === entry.id)) return;
  let at = bucket.length;
  while (at > 0 && compareRanked(entry, bucket[at - 1]!) < 0) at--;
  bucket.splice(at, 0, entry);
  if (bucket.length > MAX_RELATED) bucket.pop();
}

function compareRanked(a: Ranked, b: Ranked): number {
  return b.createdAt - a.createdAt || b.id.localeCompare(a.id);
}

function symbolFrom(file: string, id: string, state: SymbolRecord): CodeSymbol {
  const match = /^@simbolo\[.*\]: kind=([a-z]+), exported=(?:true|false), line=(\d+)$/m.exec(state.origin.body);
  const kind = match && SYMBOL_KINDS.has(match[1]!) ? match[1] as SymbolKind : "unknown";
  const prefix = `${file}#`;
  return {
    id,
    name: id.startsWith(prefix) ? id.slice(prefix.length) : id.slice(id.lastIndexOf("#") + 1),
    kind,
    file,
    exported: state.exported,
    line: match ? Number(match[2]) : 0,
    signature: state.signature,
  };
}

function importFrom(file: string, module: string, origin: IndexedCodeEvent): CodeImport {
  const match = /^@import\[.*\]: module=.*, external=(true|false), names=\[(.*)\]$/m.exec(origin.body);
  return {
    file,
    module,
    names: match ? match[2]!.split(",").filter(Boolean) : [],
    external: match ? match[1] === "true" : !module.startsWith("."),
  };
}

function bodyList(body: string, label: string): readonly string[] {
  const match = new RegExp(`^@${label}: \\[(.*)\\]$`, "m").exec(body);
  return match ? match[1]!.split(",").filter(Boolean) : [];
}

function stringOrEmpty(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function normalizePath(value: string): string {
  return value.replace(/\\/g, "/").replace(/^\.\//, "");
}

function fileStem(value: string): string {
  return normalizePath(value)
    .replace(/\/[Ii][Nn][Dd][Ee][Xx]\.[cm]?[jt]sx?$/, "")
    .replace(/\.[cm]?[jt]sx?$/i, "");
}

function importStem(fromFile: string, module: string): string {
  const base = normalizePath(fromFile).split("/").slice(0, -1);
  for (const segment of normalizePath(module).split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") base.pop();
    else base.push(segment);
  }
  return fileStem(base.join("/"));
}
