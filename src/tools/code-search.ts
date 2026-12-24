import { closeSync, fstatSync, openSync, readdirSync, readSync, statSync } from "node:fs";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { isIgnored, loadGitignore, type IgnoreRule } from "./gitignore.js";

export const CODE_SEARCH_IGNORE: ReadonlySet<string> = new Set([
  "node_modules", ".git", "dist", "build", ".next", ".turbo", ".cache",
  "coverage", ".venv", "venv", "__pycache__", "target", ".idea", ".vscode",
]);

const BINARY_EXTENSIONS: ReadonlySet<string> = new Set([
  "png", "jpg", "jpeg", "gif", "webp", "ico", "icns", "bmp", "tiff", "psd", "pdf", "zip", "gz", "tgz", "bz2", "xz", "zst",
  "rar", "7z", "jar", "exe", "dll", "so", "dylib", "node", "wasm", "class", "pyc", "o", "a", "woff", "woff2", "ttf", "otf",
  "eot", "mp3", "mp4", "mov", "avi", "webm", "ogg", "wav", "flac", "db", "sqlite", "sqlite3", "bin", "pak", "asar", "lockb", "heic",
]);

const MAX_FILE_BYTES = 1_000_000;
const CACHE_BYTES = 64 * 1024 * 1024;

interface CachedSource {
  readonly mtimeMs: number;
  readonly size: number;
  readonly buffer: Buffer | null;
  text?: string;
  lower?: string;
  lowerBytes?: Buffer;
  vocabulary?: Vocabulary;
  outline?: readonly OutlineSymbol[];
}

interface Vocabulary {
  readonly text: string;
  readonly starts: Int32Array;
  readonly counts: Int32Array;
}

interface CachedDirectory {
  readonly mtimeMs: number;
  readonly ctimeMs: number;
  readonly ino: number;
  readonly entries: readonly { readonly name: string; readonly directory: boolean; readonly file: boolean }[];
}

const directoryCache = new Map<string, CachedDirectory>();

export function listDirectory(abs: string): CachedDirectory["entries"] | null {
  let info: import("node:fs").Stats;
  try { info = statSync(abs); } catch { return null; }
  const { mtimeMs, ctimeMs, ino } = info;
  const hit = directoryCache.get(abs);
  if (hit && hit.mtimeMs === mtimeMs && hit.ctimeMs === ctimeMs && hit.ino === ino) return hit.entries;
  let raw: import("node:fs").Dirent[];
  try { raw = readdirSync(abs, { withFileTypes: true }); } catch { return null; }
  const entries = raw.map(entry => ({ name: entry.name, directory: entry.isDirectory(), file: entry.isFile() }));
  if (directoryCache.size > 20_000) directoryCache.clear();
  directoryCache.set(abs, { mtimeMs, ctimeMs, ino, entries });
  return entries;
}

const sourceCache = new Map<string, CachedSource>();
let cachedBytes = 0;

export function clearSourceCache(): void {
  pendingVocabulary.clear();
  sourceCache.clear();
  directoryCache.clear();
  cachedBytes = 0;
}

function asciiLower(buffer: Buffer): Buffer {
  const lower = Buffer.from(buffer);
  for (let i = 0; i < lower.length; i++) {
    const byte = lower[i]!;
    if (byte >= 65 && byte <= 90) lower[i] = byte + 32;
  }
  return lower;
}

function sourceLowerBytes(entry: CachedSource): Buffer | null {
  if (!entry.buffer) return null;
  entry.lowerBytes ??= asciiLower(entry.buffer);
  return entry.lowerBytes;
}

const isAscii = (text: string): boolean => !/[^\x00-\x7f]/.test(text);

function sourceVocabulary(entry: CachedSource): Vocabulary | null {
  if (entry.vocabulary) return entry.vocabulary;
  const bytes = sourceLowerBytes(entry);
  if (!bytes) return null;
  const counts = new Map<string, number>();
  for (const token of bytes.toString("latin1").match(/[a-z0-9_$]{2,}/g) ?? []) counts.set(token, (counts.get(token) ?? 0) + 1);
  const starts = new Int32Array(counts.size);
  const values = new Int32Array(counts.size);
  const parts: string[] = [];
  let offset = 0;
  let index = 0;
  for (const [token, count] of counts) {
    starts[index] = offset;
    values[index] = count;
    parts.push(token);
    offset += token.length + 1;
    index++;
  }
  entry.vocabulary = { text: parts.join("\n"), starts, counts: values };
  return entry.vocabulary;
}

const pendingVocabulary = new Set<CachedSource>();
let vocabularyTimer: ReturnType<typeof setTimeout> | undefined;

function drainVocabulary(): void {
  vocabularyTimer = undefined;
  const deadline = performance.now() + 4;
  for (const entry of pendingVocabulary) {
    pendingVocabulary.delete(entry);
    sourceVocabulary(entry);
    if (performance.now() > deadline) break;
  }
  if (pendingVocabulary.size) scheduleVocabularyDrain();
}

function scheduleVocabularyDrain(): void {
  if (vocabularyTimer) return;
  vocabularyTimer = setTimeout(drainVocabulary, 0);
  vocabularyTimer.unref?.();
}

function queueVocabulary(entry: CachedSource): void {
  pendingVocabulary.add(entry);
  scheduleVocabularyDrain();
}

export function buildPendingVocabulary(): void {
  for (const entry of pendingVocabulary) sourceVocabulary(entry);
  pendingVocabulary.clear();
}

function tokenIndexAt(starts: Int32Array, position: number): number {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (starts[middle]! <= position) low = middle;
    else high = middle - 1;
  }
  return low;
}

function vocabularyCount(vocabulary: Vocabulary, term: string, cap: number): number {
  let count = 0;
  let at = vocabulary.text.indexOf(term);
  while (at >= 0 && count < cap) {
    const token = tokenIndexAt(vocabulary.starts, at);
    count += vocabulary.counts[token]!;
    const next = token + 1 < vocabulary.starts.length ? vocabulary.starts[token + 1]! : vocabulary.text.length;
    at = vocabulary.text.indexOf(term, next);
  }
  return Math.min(count, cap);
}

function cachedOutline(entry: CachedSource, extension: string): readonly OutlineSymbol[] {
  entry.outline ??= outlineSource(sourceText(entry) ?? "", extension);
  return entry.outline;
}

function cacheSource(abs: string, entry: CachedSource): CachedSource {
  const previous = sourceCache.get(abs);
  if (previous) { cachedBytes -= previous.buffer?.length ?? 0; sourceCache.delete(abs); }
  const size = entry.buffer?.length ?? 0;
  while (cachedBytes + size > CACHE_BYTES && sourceCache.size) {
    const [oldest, value] = sourceCache.entries().next().value as [string, CachedSource];
    cachedBytes -= value.buffer?.length ?? 0;
    sourceCache.delete(oldest);
  }
  sourceCache.set(abs, entry);
  cachedBytes += size;
  return entry;
}

function cachedSource(abs: string, known?: ReadonlyMap<string, import("node:fs").Stats | null>): CachedSource | null {
  let info: import("node:fs").Stats;
  if (known?.has(abs)) {
    const primed = known.get(abs);
    if (!primed) return null;
    info = primed;
  } else {
    try { info = statSync(abs); } catch { return null; }
  }
  const hit = sourceCache.get(abs);
  if (hit && hit.mtimeMs === info.mtimeMs && hit.size === info.size) return hit;
  if (info.size > MAX_FILE_BYTES) return cacheSource(abs, { mtimeMs: info.mtimeMs, size: info.size, buffer: null });
  return cacheSource(abs, { mtimeMs: info.mtimeMs, size: info.size, buffer: readBuffer(abs) });
}

function sourceText(entry: CachedSource): string | null {
  if (!entry.buffer) return null;
  entry.text ??= entry.buffer.toString("utf8");
  return entry.text;
}

function sourceLower(entry: CachedSource): string | null {
  const text = sourceText(entry);
  if (text === null) return null;
  entry.lower ??= text.toLowerCase();
  return entry.lower;
}

export interface SearchSourceFile {
  readonly abs: string;
  readonly rel: string;
}

export interface WalkOptions {
  readonly maxFiles?: number;
  readonly visible?: (abs: string) => boolean;
  readonly glob?: RegExp | null;
  readonly gitignore?: boolean;
  readonly stats?: ReadonlyMap<string, import("node:fs").Stats | null>;
  readonly files?: readonly SearchSourceFile[];
}

export type SearchSymbolKind = "function" | "method" | "class" | "type" | "variable" | "module" | "heading";

export interface OutlineSymbol {
  readonly name: string;
  readonly kind: SearchSymbolKind;
  readonly line: number;
  readonly depth: number;
}

export function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

export function isBinaryName(name: string): boolean {
  return BINARY_EXTENSIONS.has(extensionOf(name));
}

export function listSourceFiles(root: string, options: WalkOptions = {}): SearchSourceFile[] {
  const max = options.maxFiles ?? 20_000;
  const files: SearchSourceFile[] = [];
  const useGitignore = options.gitignore !== false;
  const stack: { rel: string; rules: readonly IgnoreRule[] }[] = [{ rel: "", rules: [] }];
  while (stack.length && files.length < max) {
    const { rel: relDir, rules: inherited } = stack.pop()!;
    const entries = listDirectory(relDir ? join(root, relDir) : root);
    if (!entries) continue;
    const own = useGitignore && entries.some(entry => entry.name === ".gitignore" && entry.file) ? loadGitignore(root, relDir) : [];
    const rules = own.length ? [...inherited, ...own] : inherited;
    for (const entry of entries) {
      const rel = relDir ? `${relDir}/${entry.name}` : entry.name;
      if (entry.directory) {
        if (CODE_SEARCH_IGNORE.has(entry.name) || entry.name.startsWith(".")) continue;
        if (rules.length && isIgnored(rules, rel, true)) continue;
        if (options.visible && !options.visible(join(root, rel))) continue;
        stack.push({ rel, rules });
        continue;
      }
      if (!entry.file || isBinaryName(entry.name)) continue;
      if (rules.length && isIgnored(rules, rel, false)) continue;
      if (options.glob && !options.glob.test(entry.name) && !options.glob.test(rel)) continue;
      const abs = join(root, rel);
      if (options.visible && !options.visible(abs)) continue;
      files.push({ abs, rel });
      if (files.length >= max) break;
    }
  }
  return files.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
}

function readBuffer(abs: string): Buffer | null {
  let fd: number | undefined;
  try {
    fd = openSync(abs, "r");
    const size = fstatSync(fd).size;
    if (size > MAX_FILE_BYTES) return null;
    const buffer = Buffer.allocUnsafe(size);
    let offset = 0;
    while (offset < size) {
      const read = readSync(fd, buffer, offset, size - offset, offset);
      if (!read) break;
      offset += read;
    }
    const content = offset === size ? buffer : buffer.subarray(0, offset);
    return content.subarray(0, 8000).includes(0) ? null : content;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

export function readSourceText(abs: string): string | null {
  const entry = cachedSource(abs);
  return entry ? sourceText(entry) : null;
}

interface OutlineRule {
  readonly pattern: RegExp;
  readonly kind: SearchSymbolKind;
  readonly name: number;
}

const LANGUAGE_BY_EXTENSION: Readonly<Record<string, string>> = {
  ts: "ts", tsx: "ts", mts: "ts", cts: "ts", js: "ts", jsx: "ts", mjs: "ts", cjs: "ts", py: "py", rs: "rs", go: "go",
  java: "java", kt: "java", kts: "java", scala: "java", cs: "java", swift: "swift", rb: "rb", php: "php",
  c: "c", h: "c", cc: "c", cpp: "c", cxx: "c", hpp: "c", hh: "c", md: "md", markdown: "md",
};

const OUTLINE_RULES: Readonly<Record<string, readonly OutlineRule[]>> = {
  ts: [
    { pattern: /^\s*(?:export\s+)?(?:default\s+)?(?:declare\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/, kind: "class", name: 1 },
    { pattern: /^\s*(?:export\s+)?(?:declare\s+)?(?:interface|type|enum)\s+([A-Za-z_$][\w$]*)/, kind: "type", name: 1 },
    { pattern: /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/, kind: "function", name: 1 },
    { pattern: /^(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s+)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*(?::[^=]+)?=>/, kind: "function", name: 1 },
    { pattern: /^export\s+(?:const|let|var)\s+([A-Za-z_$][\w$]*)/, kind: "variable", name: 1 },
    { pattern: /^\s+(?:(?:public|private|protected|static|readonly|async|override|abstract|get|set)\s+)*(?!(?:if|for|while|switch|catch|return|function|new|else|do|try|with)\b)([A-Za-z_$#][\w$]*)\s*(?:<[^>]*>)?\([^)]*\)\s*(?::\s*[^{;]+)?\{\s*$/, kind: "method", name: 1 },
  ],
  py: [
    { pattern: /^\s*class\s+(\w+)/, kind: "class", name: 1 },
    { pattern: /^\s*(?:async\s+)?def\s+(\w+)/, kind: "function", name: 1 },
  ],
  rs: [
    { pattern: /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:const\s+)?(?:async\s+)?(?:unsafe\s+)?(?:extern\s+"[^"]*"\s+)?fn\s+(\w+)/, kind: "function", name: 1 },
    { pattern: /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:struct|enum|trait|union|type)\s+(\w+)/, kind: "type", name: 1 },
    { pattern: /^\s*impl(?:<[^>]*>)?\s+(?:[\w:<>, ]+\s+for\s+)?([\w:]+)/, kind: "class", name: 1 },
    { pattern: /^\s*(?:pub(?:\([^)]*\))?\s+)?mod\s+(\w+)/, kind: "module", name: 1 },
  ],
  go: [
    { pattern: /^func\s+(?:\([^)]*\)\s*)?(\w+)/, kind: "function", name: 1 },
    { pattern: /^type\s+(\w+)/, kind: "type", name: 1 },
  ],
  java: [
    { pattern: /^\s*(?:(?:public|private|protected|internal|static|final|abstract|sealed|data|open|partial|inner)\s+)*(?:class|interface|enum|record|object|struct)\s+(\w+)/, kind: "class", name: 1 },
    { pattern: /^\s*(?:(?:public|private|protected|internal|static|final|abstract|override|suspend|open|inline|operator)\s+)*fun\s+(?:<[^>]*>\s*)?(?:[\w.]+\.)?(\w+)/, kind: "function", name: 1 },
    { pattern: /^\s+(?:(?:public|private|protected|static|final|abstract|synchronized|override|virtual|async|internal)\s+)+[\w<>[\],.?\s]+?\s+(\w+)\s*\([^;]*$/, kind: "method", name: 1 },
  ],
  swift: [
    { pattern: /^\s*(?:(?:public|private|internal|open|fileprivate|final)\s+)*(?:class|struct|enum|protocol|extension|actor)\s+(\w+)/, kind: "class", name: 1 },
    { pattern: /^\s*(?:(?:public|private|internal|open|fileprivate|static|override|mutating|class)\s+)*func\s+(\w+)/, kind: "function", name: 1 },
  ],
  rb: [
    { pattern: /^\s*(?:class|module)\s+([\w:]+)/, kind: "class", name: 1 },
    { pattern: /^\s*def\s+(?:self\.)?(\w+[?!=]?)/, kind: "function", name: 1 },
  ],
  php: [
    { pattern: /^\s*(?:(?:abstract|final|readonly)\s+)*(?:class|interface|trait|enum)\s+(\w+)/, kind: "class", name: 1 },
    { pattern: /^\s*(?:(?:public|private|protected|static|abstract|final)\s+)*function\s+&?(\w+)/, kind: "function", name: 1 },
  ],
  c: [
    { pattern: /^\s*(?:typedef\s+)?(?:struct|class|enum|union|namespace)\s+(\w+)\s*(?:final\s*)?[{:]?\s*$/, kind: "type", name: 1 },
    { pattern: /^(?!(?:if|for|while|switch|return|else|do|case)\b)(?:[\w:*&<>,]+\s+)+\**([A-Za-z_][\w:~]*)\s*\([^;]*$/, kind: "function", name: 1 },
  ],
  md: [
    { pattern: /^(#{1,6})\s+(.+?)\s*#*\s*$/, kind: "heading", name: 2 },
  ],
};

function indentWidth(line: string): number {
  let width = 0;
  for (const char of line) {
    if (char === " ") width += 1;
    else if (char === "\t") width += 4;
    else break;
  }
  return width;
}

export function outlineSource(text: string, extension: string): OutlineSymbol[] {
  const language = LANGUAGE_BY_EXTENSION[extension];
  if (!language) return [];
  const rules = OUTLINE_RULES[language]!;
  const lines = text.split("\n");
  const symbols: OutlineSymbol[] = [];
  const indents: number[] = [];
  let fenced = false;
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!;
    if (line.length > 400 || !line.trim()) continue;
    if (language === "md" && line.startsWith("```")) { fenced = !fenced; continue; }
    if (fenced) continue;
    for (const rule of rules) {
      const match = rule.pattern.exec(line);
      const name = match?.[rule.name];
      if (!match || !name) continue;
      const indent = language === "md" ? (match[1]!.length - 1) * 2 : indentWidth(line);
      while (indents.length && indents[indents.length - 1]! >= indent) indents.pop();
      const depth = indents.length;
      indents.push(indent);
      const kind = rule.kind === "function" && depth > 0 ? "method" : rule.kind;
      symbols.push({ name, kind, line: index + 1, depth });
      break;
    }
  }
  return symbols;
}

export function enclosingScope(symbols: readonly OutlineSymbol[], line: number): string | undefined {
  const chain: OutlineSymbol[] = [];
  for (const symbol of symbols) {
    if (symbol.line > line) break;
    chain.length = Math.min(chain.length, symbol.depth);
    chain.push(symbol);
  }
  return chain.length ? chain.map(symbol => symbol.name).join(".") : undefined;
}

export interface GrepOptions extends WalkOptions {
  readonly query: string;
  readonly regex?: boolean;
  readonly ignoreCase?: boolean;
  readonly limit?: number;
  readonly perFile?: number;
  readonly signal?: AbortSignal;
}

export interface GrepHit {
  readonly line: number;
  readonly text: string;
  readonly scope?: string;
}

export interface GrepFileResult {
  readonly rel: string;
  readonly total: number;
  readonly hits: readonly GrepHit[];
}

export interface GrepReport {
  readonly files: readonly GrepFileResult[];
  readonly scanned: number;
  readonly matches: number;
  readonly truncated: boolean;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function grepProject(root: string, options: GrepOptions): GrepReport {
  const limit = options.limit ?? 60;
  const perFile = options.perFile ?? 6;
  const matcher = new RegExp(options.regex ? options.query : escapeRegExp(options.query), options.ignoreCase ? "i" : "");
  const needle = !options.regex && !options.ignoreCase ? Buffer.from(options.query, "utf8") : null;
  const lowered = !options.regex && options.ignoreCase ? options.query.toLowerCase() : null;
  const loweredBytes = lowered !== null && isAscii(lowered) ? Buffer.from(lowered) : null;
  const files = options.files ?? listSourceFiles(root, options);
  const results: GrepFileResult[] = [];
  let matches = 0;
  let shown = 0;
  let scanned = 0;
  for (const file of files) {
    if (options.signal?.aborted) break;
    const entry = cachedSource(file.abs, options.stats);
    if (!entry?.buffer) continue;
    scanned++;
    if (needle && !entry.buffer.includes(needle)) continue;
    if (loweredBytes && !sourceLowerBytes(entry)!.includes(loweredBytes)) continue;
    if (lowered !== null && !loweredBytes && !sourceLower(entry)!.includes(lowered)) continue;
    const text = sourceText(entry)!;
    if (!needle && lowered === null && !matcher.test(text)) continue;
    const lines = text.split("\n");
    const hits: { line: number; text: string }[] = [];
    let total = 0;
    for (let index = 0; index < lines.length; index++) {
      const line = lines[index]!;
      if (!matcher.test(line.length > 2000 ? line.slice(0, 2000) : line)) continue;
      total++;
      if (hits.length < perFile && shown < limit) { hits.push({ line: index + 1, text: line.trim().slice(0, 200) }); shown++; }
    }
    if (!total) continue;
    matches += total;
    const symbols = hits.length ? cachedOutline(entry, extensionOf(file.rel)) : [];
    results.push({ rel: file.rel, total, hits: hits.map(hit => { const scope = enclosingScope(symbols, hit.line); return scope ? { ...hit, scope } : hit; }) });
  }
  return { files: results.sort((a, b) => b.total - a.total || (a.rel < b.rel ? -1 : 1)), scanned, matches, truncated: matches > shown };
}

export interface FindOptions extends WalkOptions {
  readonly terms: readonly string[];
  readonly limit?: number;
}

export interface FindResult {
  readonly rel: string;
  readonly score: number;
  readonly reasons: readonly string[];
  readonly symbols: readonly OutlineSymbol[];
}

export interface FindReport {
  readonly results: readonly FindResult[];
  readonly scanned: number;
}

function countOccurrences(haystack: string | Buffer, needle: string | Buffer, cap: number): number {
  let count = 0;
  const step = needle.length;
  for (let at = (haystack as Buffer).indexOf(needle as Buffer); at >= 0 && count < cap; at = (haystack as Buffer).indexOf(needle as Buffer, at + step)) count++;
  return count;
}

export function splitTermList(raw: readonly string[]): string[] {
  return [...new Set(raw.flatMap(term => term.toLowerCase().split(/[\s,]+/)).filter(term => term.length >= 2))];
}

export function findFiles(root: string, options: FindOptions): FindReport {
  const terms = splitTermList(options.terms);
  const limit = options.limit ?? 10;
  if (!terms.length) return { results: [], scanned: 0 };
  const tokenTerms = terms.map(term => /^[a-z0-9_$]+$/.test(term));
  const termBytes = terms.map(term => (isAscii(term) ? Buffer.from(term) : null));
  const files = options.files ?? listSourceFiles(root, options);
  const scored: { file: SearchSourceFile; entry: CachedSource; score: number; reasons: string[] }[] = [];
  let scanned = 0;
  for (const file of files) {
    const entry = cachedSource(file.abs, options.stats);
    const bytes = entry ? sourceLowerBytes(entry) : null;
    if (!entry || !bytes) continue;
    const vocabulary = entry.vocabulary;
    if (!vocabulary) queueVocabulary(entry);
    scanned++;
    const relLower = file.rel.toLowerCase();
    const slash = relLower.lastIndexOf("/");
    const base = relLower.slice(slash + 1).replace(/\.[^.]+$/, "");
    let score = 0;
    let matched = 0;
    const reasons: string[] = [];
    for (let index = 0; index < terms.length; index++) {
      const term = terms[index]!;
      let hit = false;
      if (base === term) { score += 12; hit = true; reasons.push(`nome=${term}`); }
      else if (base.includes(term)) { score += 8; hit = true; reasons.push(`nome~${term}`); }
      else if (relLower.includes(term)) { score += 3; hit = true; reasons.push(`percorso~${term}`); }
      const asciiTerm = termBytes[index];
      const count = vocabulary && tokenTerms[index] ? vocabularyCount(vocabulary, term, 64)
        : asciiTerm ? countOccurrences(bytes, asciiTerm, 64) : countOccurrences(sourceLower(entry)!, term, 64);
      if (count) { score += Math.log2(1 + count) * 1.5; hit = true; reasons.push(`${term}×${count}${count >= 64 ? "+" : ""}`); }
      if (hit) matched++;
    }
    if (!matched) continue;
    score += (matched / terms.length) ** 2 * 6;
    scored.push({ file, entry, score, reasons });
  }
  scored.sort((a, b) => b.score - a.score);
  const candidates = scored.slice(0, Math.max(limit * 3, 30)).map(candidate => {
    const outline = cachedOutline(candidate.entry, extensionOf(candidate.file.rel));
    const symbols = outline.filter(symbol => terms.some(term => symbol.name.toLowerCase().includes(term)));
    const bonus = Math.min(12, symbols.length * 4);
    return { rel: candidate.file.rel, score: Number((candidate.score + bonus).toFixed(2)),
      reasons: symbols.length ? [...candidate.reasons, `simboli:${symbols.length}`] : candidate.reasons, symbols: symbols.slice(0, 5) };
  });
  candidates.sort((a, b) => b.score - a.score || (a.rel < b.rel ? -1 : 1));
  return { results: candidates.slice(0, limit), scanned };
}

const parallelStat = typeof (globalThis as { Bun?: unknown }).Bun !== "undefined";

async function primed<T extends WalkOptions>(root: string, options: T): Promise<T> {
  const files = options.files ?? listSourceFiles(root, options);
  if (!parallelStat) return { ...options, files };
  const results = await Promise.all(files.map(file => stat(file.abs).catch(() => null)));
  return { ...options, files, stats: new Map(files.map((file, index) => [file.abs, results[index] ?? null])) };
}

export async function grepProjectAsync(root: string, options: GrepOptions): Promise<GrepReport> {
  return grepProject(root, await primed(root, options));
}

export async function findFilesAsync(root: string, options: FindOptions): Promise<FindReport> {
  return findFiles(root, await primed(root, options));
}
