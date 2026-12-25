import { unmarkPasted } from "../core/pasted-text.js";
import { closeSync, existsSync, fstatSync, openSync, readdirSync, readFileSync, readSync, statSync, writeFileSync, type Stats } from "node:fs";
import { join } from "node:path";
import { redactSecrets } from "../core/secrets.js";

const INDEX_FILE = "session-index.json";
const INDEX_VERSION = 2;
const MAX_LINE_CHARS = 120_000;
const MAX_FILE_BYTES = 24 * 1024 * 1024;
const MAX_SESSIONS_INDEXED = 400;
const MAX_TERMS_PER_SESSION = 160;
const MAX_TEXT_PER_SESSION = 240_000;
const STOPWORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "have", "has", "not", "you", "your",
  "che", "con", "per", "una", "uno", "del", "della", "delle", "dei", "degli", "nel", "nella",
  "sono", "come", "piu", "non", "gli", "alla", "allo", "agli", "sul", "sulla", "cosa", "quando",
  "poi", "anche", "solo", "fare", "fatto", "essere", "ecco", "ora", "adesso", "quindi", "perche",
]);

export interface SessionIndexEntry {
  readonly id: string;
  readonly file: string;
  readonly mtimeMs: number;
  readonly size: number;
  readonly startedAt: number;
  readonly endedAt: number;
  readonly turns: number;
  readonly objective: string;
  readonly name: string;
  readonly terms: Readonly<Record<string, number>>;
}

export interface SessionIndex {
  readonly version: number;
  readonly entries: readonly SessionIndexEntry[];
}

export interface SessionHit {
  readonly id: string;
  readonly objective: string;
  readonly name: string;
  readonly endedAt: number;
  readonly turns: number;
  readonly score: number;
  readonly matched: number;
  readonly snippets: readonly string[];
}

export function normalizeTerms(text: string): readonly string[] {
  return String(text || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, " ")
    .split(/\s+/)
    .filter((term) => term.length >= 3 && term.length <= 40 && !STOPWORDS.has(term) && !/^\d+$/.test(term));
}

function lineText(line: string): { readonly role: string; readonly text: string; readonly ts: number } | null {
  if (!line || line.length > MAX_LINE_CHARS) return null;
  if (!line.includes("\"message\"")) return null;
  let row: Record<string, unknown>;
  try { row = JSON.parse(line) as Record<string, unknown>; } catch { return null; }
  const message = row["message"] as { role?: unknown; content?: unknown } | undefined;
  if (!message) return null;
  const role = String(message.role ?? "");
  if (role !== "user" && role !== "assistant") return null;
  const blocks = Array.isArray(message.content) ? message.content : [];
  const parts: string[] = [];
  for (const block of blocks) {
    const item = block as { type?: unknown; text?: unknown };
    if (String(item.type ?? "") === "text" && typeof item.text === "string") parts.push(item.text);
  }
  if (typeof message.content === "string") parts.push(message.content);
  const text = unmarkPasted(parts.join(" ")).replace(/\s+/g, " ").trim();
  if (!text) return null;
  return { role, text, ts: Number(row["ts"]) || 0 };
}

const BOILERPLATE = /^\s*(?:\[COLLABORATORE|\[VASSALLO|\[GOBIDGROUP_GOAL\]|INDICE\s+\d\s*=|<!--\s*gobidgroup:|@regno|@stato\[)/i;
const OBJECTIVE_MARKER = /(?:OBIETTIVO_ATTIVITA|OBIETTIVO_CASTELLO|OBIETTIVO|GOAL)\s*[:=]\s*(.{4,})/i;

export function pickObjective(userTexts: readonly string[]): string {
  const cut = (text: string) => redactSecrets(text.split(/\s(?:MODE|CHECKPOINT_PRECEDENTE|CHECKPOINT|INDICE|OUTPUT)\s*[:=]/)[0]!.trim()).slice(0, 200);
  const plain = userTexts.find((text) => !BOILERPLATE.test(text));
  if (plain) return cut(plain);
  for (const text of userTexts.slice(0, 6)) {
    const marker = OBJECTIVE_MARKER.exec(text);
    if (marker && marker[1]) return cut(marker[1]);
  }
  return cut(userTexts[0] ?? "");
}

interface SessionScan {
  readonly ino: number;
  readonly dev: number;
  offset: number;
  turns: number;
  startedAt: number;
  endedAt: number;
  readonly userTexts: string[];
  readonly chunks: string[];
  textSize: number;
}

type SessionRead = { readonly turns: number; readonly text: string; readonly objective: string; readonly startedAt: number; readonly endedAt: number };

const MESSAGE_KEY = Buffer.from('"message"');
const MAX_LINE_BYTES = MAX_LINE_CHARS * 3;
const SCAN_CHUNK = 4 << 20;
const MAX_LIVE_SCANS = 8;
const liveScans = new Map<string, SessionScan>();
const emptyScans = new Set<string>();
const MAX_EMPTY_SCANS = 2000;

export function clearSessionScanCache(): void {
  liveScans.clear();
  emptyScans.clear();
}

function scanKey(file: string, stat: Stats): string {
  return `${file}\0${stat.ino}\0${stat.dev}\0${stat.size}\0${stat.mtimeMs}`;
}

function readBlock(fd: number, buffer: Buffer, position: number): number {
  let read = 0;
  while (read < buffer.length) {
    const n = readSync(fd, buffer, read, buffer.length - read, position + read);
    if (n <= 0) break;
    read += n;
  }
  return read;
}

function messageLine(data: Buffer, start: number, end: number): string | null {
  if (end <= start || end - start > MAX_LINE_BYTES) return null;
  const at = data.indexOf(MESSAGE_KEY, start);
  if (at < 0 || at >= end) return null;
  return data.toString("utf8", start, end);
}

function scanMessageLines(file: string, from: number, visit: (line: string) => boolean | void, maxBytes = Infinity): { readonly offset: number; readonly tail: string | null; readonly partial?: true } {
  const fd = openSync(file, "r");
  try {
    const remaining = fstatSync(fd).size - from;
    if (remaining <= 0) return { offset: from, tail: null };
    const buffer = Buffer.allocUnsafe(Math.min(SCAN_CHUNK, remaining));
    let carry = Buffer.alloc(0);
    let lineStart = from;
    let skipping = false;
    let position = from;
    for (;;) {
      const read = readBlock(fd, buffer, position);
      if (read <= 0) break;
      const chunk = buffer.subarray(0, read);
      const chunkOffset = position;
      position += read;
      let start = 0;
      for (let end = chunk.indexOf(0x0a); end >= 0; end = chunk.indexOf(0x0a, start)) {
        if (!skipping) {
          const data = carry.length ? Buffer.concat([carry, chunk.subarray(start, end)]) : chunk.subarray(start, end);
          const line = messageLine(data, 0, data.length);
          if (line !== null && visit(line) === true) return { offset: -1, tail: null };
        }
        carry = Buffer.alloc(0);
        skipping = false;
        start = end + 1;
        lineStart = chunkOffset + start;
        if (lineStart - from >= maxBytes) return { offset: lineStart, tail: null, partial: true };
      }
      if (skipping) continue;
      const rest = chunk.subarray(start);
      if (carry.length + rest.length > MAX_LINE_BYTES) {
        skipping = true;
        carry = Buffer.alloc(0);
      } else carry = carry.length ? Buffer.concat([carry, rest]) : Buffer.from(rest);
    }
    return { offset: lineStart, tail: skipping ? null : messageLine(carry, 0, carry.length) };
  } finally {
    closeSync(fd);
  }
}

function primeSessionScan(file: string, stat: Stats, maxBytes: number): { readonly complete: boolean; readonly progressed: boolean } {
  const known = liveScans.get(file);
  const scan = known && known.ino === stat.ino && known.dev === stat.dev && known.offset <= stat.size ? known : freshScan(stat.ino, stat.dev);
  liveScans.delete(file);
  liveScans.set(file, scan);
  while (liveScans.size > MAX_LIVE_SCANS) liveScans.delete(liveScans.keys().next().value!);
  if (scan.offset >= stat.size) return { complete: true, progressed: false };
  try {
    const result = scanMessageLines(file, scan.offset, (line) => { absorb(scan, line); }, maxBytes);
    scan.offset = result.offset;
    return { complete: !result.partial, progressed: true };
  } catch {
    liveScans.delete(file);
    return { complete: true, progressed: true };
  }
}

function absorb(scan: SessionScan, line: string): void {
  const parsed = lineText(line);
  if (!parsed) return;
  scan.turns += 1;
  if (parsed.ts) {
    if (!scan.startedAt) scan.startedAt = parsed.ts;
    scan.endedAt = parsed.ts;
  }
  if (parsed.role === "user" && scan.userTexts.length < 6) scan.userTexts.push(parsed.text);
  if (scan.textSize < MAX_TEXT_PER_SESSION) {
    scan.chunks.push(parsed.text);
    scan.textSize += parsed.text.length;
  }
}

function freshScan(ino: number, dev: number): SessionScan {
  return { ino, dev, offset: 0, turns: 0, startedAt: 0, endedAt: 0, userTexts: [], chunks: [], textSize: 0 };
}

function readSession(file: string, stat?: { readonly ino: number; readonly dev: number; readonly size: number }): SessionRead {
  const known = liveScans.get(file);
  let scan = known && stat && known.ino === stat.ino && known.dev === stat.dev && known.offset <= stat.size ? known : freshScan(stat?.ino ?? 0, stat?.dev ?? 0);
  let tail: string | null = null;
  if (stat && scan === known && scan.offset === stat.size) return finishRead(scan, null);
  try {
    const result = scanMessageLines(file, scan.offset, (line) => { absorb(scan, line); });
    scan.offset = result.offset;
    tail = result.tail;
  } catch {
    scan = freshScan(0, 0);
  }
  if (stat) {
    liveScans.delete(file);
    liveScans.set(file, scan);
    while (liveScans.size > MAX_LIVE_SCANS) liveScans.delete(liveScans.keys().next().value!);
  }
  return finishRead(scan, tail);
}

function finishRead(scan: SessionScan, tail: string | null): SessionRead {
  const view: SessionScan = tail === null ? scan : { ...scan, userTexts: [...scan.userTexts], chunks: [...scan.chunks] };
  if (tail !== null) absorb(view, tail);
  return { turns: view.turns, text: view.chunks.join("\n"), objective: pickObjective(view.userTexts), startedAt: view.startedAt, endedAt: view.endedAt };
}

function termCounts(text: string): Record<string, number> {
  const counts = new Map<string, number>();
  for (const term of normalizeTerms(text)) counts.set(term, (counts.get(term) ?? 0) + 1);
  return Object.fromEntries(
    [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, MAX_TERMS_PER_SESSION),
  );
}

function loadIndex(sessionDir: string): SessionIndex {
  const file = join(sessionDir, INDEX_FILE);
  if (!existsSync(file)) return { version: INDEX_VERSION, entries: [] };
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as SessionIndex;
    if (!parsed || parsed.version !== INDEX_VERSION || !Array.isArray(parsed.entries)) {
      return { version: INDEX_VERSION, entries: [] };
    }
    return parsed;
  } catch {
    return { version: INDEX_VERSION, entries: [] };
  }
}

function saveIndex(sessionDir: string, index: SessionIndex): void {
  try {
    writeFileSync(join(sessionDir, INDEX_FILE), JSON.stringify(index), "utf8");
  } catch {
  }
}

export function refreshSessionIndex(sessionDir: string, opts: { readonly skipId?: string } = {}): SessionIndex {
  return buildSessionIndex(sessionDir, opts).index;
}

export function warmSessionIndex(sessionDir: string, maxBytes: number): boolean {
  return buildSessionIndex(sessionDir, {}, Math.max(1, maxBytes)).done;
}

function buildSessionIndex(sessionDir: string, opts: { readonly skipId?: string }, warmBytes?: number): { readonly index: SessionIndex; readonly done: boolean } {
  if (!sessionDir || !existsSync(sessionDir)) return { index: { version: INDEX_VERSION, entries: [] }, done: true };
  let budgetUsed = false;
  let done = true;
  const previous = new Map(loadIndex(sessionDir).entries.map((entry) => [entry.file, entry] as const));
  let files: string[] = [];
  try {
    files = readdirSync(sessionDir).filter((name) => name.endsWith(".jsonl") && !name.startsWith(".") && !name.includes(".memory.events") && !name.includes(".rooms"));
  } catch {
    files = [];
  }
  const entries: SessionIndexEntry[] = [];
  const stats = new Map<string, Stats>();
  for (const name of files) { try { stats.set(name, statSync(join(sessionDir, name))); } catch { } }
  const chosen = files.length > MAX_SESSIONS_INDEXED
    ? new Set([...stats.keys()].sort((a, b) => stats.get(b)!.mtimeMs - stats.get(a)!.mtimeMs || a.localeCompare(b)).slice(0, MAX_SESSIONS_INDEXED))
    : null;
  for (const name of files) {
    if (chosen && !chosen.has(name)) continue;
    const id = name.replace(/\.jsonl$/i, "");
    if (opts.skipId && id === opts.skipId) continue;
    const file = join(sessionDir, name);
    const stat = stats.get(name);
    if (!stat || !stat.isFile() || stat.size > MAX_FILE_BYTES) continue;
    const known = previous.get(name);
    if (known && known.mtimeMs === stat.mtimeMs && known.size === stat.size) {
      entries.push(known);
      continue;
    }
    const key = scanKey(file, stat);
    if (emptyScans.has(key)) continue;
    if (warmBytes !== undefined) {
      if (budgetUsed) { done = false; continue; }
      const primed = primeSessionScan(file, stat, warmBytes);
      budgetUsed = primed.progressed;
      if (!primed.complete) { done = false; continue; }
    }
    const read = readSession(file, stat);
    if (!read.turns) {
      if (emptyScans.size >= MAX_EMPTY_SCANS) emptyScans.clear();
      emptyScans.add(key);
      continue;
    }
    entries.push({
      id,
      file: name,
      mtimeMs: stat.mtimeMs,
      size: stat.size,
      startedAt: read.startedAt || stat.mtimeMs,
      endedAt: read.endedAt || stat.mtimeMs,
      turns: read.turns,
      objective: read.objective,
      name: "",
      terms: termCounts(read.text),
    });
  }
  const index: SessionIndex = { version: INDEX_VERSION, entries };
  const before = [...previous.values()];
  if (entries.length !== before.length || entries.some((entry, i) => entry !== before[i])) saveIndex(sessionDir, index);
  return { index, done };
}

function snippetsFor(sessionDir: string, entry: SessionIndexEntry, terms: readonly string[], max = 2): readonly string[] {
  const file = /^(?:[A-Za-z]:|[\\/])/.test(entry.file) ? entry.file : join(sessionDir, entry.file);
  const out: string[] = [];
  if (max <= 0) return out;
  try {
    const visit = (line: string): boolean => {
      const parsed = lineText(line);
      if (!parsed) return false;
      const haystack = normalizeTerms(parsed.text);
      const found = terms.find((term) => haystack.includes(term));
      if (!found) return false;
      const position = parsed.text.toLowerCase().indexOf(found);
      const start = Math.max(0, position - 90);
      const cut = parsed.text.slice(start, start + 260).trim();
      out.push(`${parsed.role === "user" ? "utente" : "agente"}: ${start > 0 ? "…" : ""}${cut}${start + 260 < parsed.text.length ? "…" : ""}`);
      return out.length >= max;
    };
    const { tail } = scanMessageLines(file, 0, visit);
    if (tail !== null && out.length < max) visit(tail);
  } catch {
    return [];
  }
  return out;
}

export function sessionDirsFor(sessionDir: string, limit = 60): readonly string[] {
  const dirs = [sessionDir];
  const match = /^(.*)[\\/]([^\\/]+)[\\/]\.talos[\\/]sessions[\\/]?$/.exec(sessionDir);
  const parent = match?.[1];
  const own = match?.[2];
  if (!parent || !own || !/^run-/.test(own)) return dirs;
  let siblings: string[] = [];
  try {
    siblings = readdirSync(parent)
      .filter((name) => /^run-/.test(name) && name !== own)
      .map((name) => join(parent, name, ".talos", "sessions"))
      .filter((dir) => existsSync(dir));
  } catch {
    siblings = [];
  }
  siblings.sort((a, b) => {
    const at = (() => { try { return statSync(a).mtimeMs; } catch { return 0; } })();
    const bt = (() => { try { return statSync(b).mtimeMs; } catch { return 0; } })();
    return bt - at;
  });
  return [...dirs, ...siblings.slice(0, limit)];
}

export function searchSessions(
  sessionDir: string,
  query: string,
  opts: { readonly limit?: number; readonly skipId?: string; readonly withSnippets?: boolean } = {},
): readonly SessionHit[] {
  const terms = [...new Set(normalizeTerms(query))];
  if (!terms.length) return [];
  const dirs = sessionDirsFor(sessionDir);
  const index: SessionIndex = dirs.length === 1
    ? refreshSessionIndex(sessionDir, { skipId: opts.skipId })
    : {
      version: INDEX_VERSION,
      entries: dirs.flatMap((dir) => refreshSessionIndex(dir, { skipId: opts.skipId }).entries
        .map((entry) => ({ ...entry, file: join(dir, entry.file) }))),
    };
  const limit = Math.max(1, Math.min(20, opts.limit ?? 5));
  const scored = index.entries
    .map((entry) => {
      let score = 0;
      let matched = 0;
      for (const term of terms) {
        const count = entry.terms[term] ?? 0;
        if (count > 0) {
          matched += 1;
          score += 1 + Math.log1p(count);
        }
      }
      if (matched === terms.length && terms.length > 1) score *= 1.6;
      return { entry, score, matched };
    })
    .filter((row) => row.matched > 0)
    .sort((a, b) => b.score - a.score || b.entry.endedAt - a.entry.endedAt)
    .slice(0, limit);
  return scored.map((row) => ({
    id: row.entry.id,
    objective: redactSecrets(row.entry.objective),
    name: redactSecrets(row.entry.name),
    endedAt: row.entry.endedAt,
    turns: row.entry.turns,
    score: Number(row.score.toFixed(2)),
    matched: row.matched,
    snippets: opts.withSnippets === false ? [] : snippetsFor(sessionDir, row.entry, terms),
  }));
}

export function describeWhen(ts: number, now = Date.now()): string {
  const ms = Math.max(0, now - ts);
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return `${minutes} min fa`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h fa`;
  const days = Math.round(hours / 24);
  return days <= 1 ? "ieri" : `${days} giorni fa`;
}

export function formatSessionHits(hits: readonly SessionHit[], now = Date.now()): string {
  if (!hits.length) return "";
  const blocks = hits.map((hit) => {
    const head = `[sessione ${hit.id} · ${describeWhen(hit.endedAt, now)} · ${hit.turns} turni]`
      + (hit.objective ? ` obiettivo: ${hit.objective}` : "");
    return [head, ...hit.snippets.map((line) => `  ${line}`)].join("\n");
  });
  return ["SESSIONI PRECEDENTI (conversazioni archiviate, non memoria curata)", ...blocks].join("\n");
}
