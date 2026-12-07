import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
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
  const text = parts.join(" ").replace(/\s+/g, " ").trim();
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

function readSession(file: string): { readonly turns: number; readonly text: string; readonly objective: string; readonly startedAt: number; readonly endedAt: number } {
  let raw = "";
  try { raw = readFileSync(file, "utf8"); } catch { raw = ""; }
  let turns = 0;
  const userTexts: string[] = [];
  let startedAt = 0;
  let endedAt = 0;
  const chunks: string[] = [];
  let size = 0;
  for (const line of raw.split("\n")) {
    const parsed = lineText(line);
    if (!parsed) continue;
    turns += 1;
    if (parsed.ts) {
      if (!startedAt) startedAt = parsed.ts;
      endedAt = parsed.ts;
    }
    if (parsed.role === "user" && userTexts.length < 6) userTexts.push(parsed.text);
    if (size < MAX_TEXT_PER_SESSION) {
      chunks.push(parsed.text);
      size += parsed.text.length;
    }
  }
  return { turns, text: chunks.join("\n"), objective: pickObjective(userTexts), startedAt, endedAt };
}

function topTerms(text: string): Record<string, number> {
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
  if (!sessionDir || !existsSync(sessionDir)) return { version: INDEX_VERSION, entries: [] };
  const previous = new Map(loadIndex(sessionDir).entries.map((entry) => [entry.file, entry] as const));
  let files: string[] = [];
  try {
    files = readdirSync(sessionDir).filter((name) => name.endsWith(".jsonl") && !name.startsWith(".") && !name.includes(".memory.events") && !name.includes(".rooms"));
  } catch {
    files = [];
  }
  const entries: SessionIndexEntry[] = [];
  for (const name of files.slice(0, MAX_SESSIONS_INDEXED)) {
    const id = name.replace(/\.jsonl$/i, "");
    if (opts.skipId && id === opts.skipId) continue;
    const file = join(sessionDir, name);
    let stat;
    try { stat = statSync(file); } catch { continue; }
    if (!stat.isFile() || stat.size > MAX_FILE_BYTES) continue;
    const known = previous.get(name);
    if (known && known.mtimeMs === stat.mtimeMs && known.size === stat.size) {
      entries.push(known);
      continue;
    }
    const read = readSession(file);
    if (!read.turns) continue;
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
      terms: topTerms(read.text),
    });
  }
  const index: SessionIndex = { version: INDEX_VERSION, entries };
  saveIndex(sessionDir, index);
  return index;
}

function snippetsFor(sessionDir: string, entry: SessionIndexEntry, terms: readonly string[], max = 2): readonly string[] {
  const file = /^(?:[A-Za-z]:|[\\/])/.test(entry.file) ? entry.file : join(sessionDir, entry.file);
  let raw = "";
  try { raw = readFileSync(file, "utf8"); } catch { return []; }
  const out: string[] = [];
  for (const line of raw.split("\n")) {
    if (out.length >= max) break;
    const parsed = lineText(line);
    if (!parsed) continue;
    const haystack = normalizeTerms(parsed.text);
    const found = terms.find((term) => haystack.includes(term));
    if (!found) continue;
    const position = parsed.text.toLowerCase().indexOf(found);
    const start = Math.max(0, position - 90);
    const cut = parsed.text.slice(start, start + 260).trim();
    out.push(`${parsed.role === "user" ? "utente" : "agente"}: ${start > 0 ? "…" : ""}${cut}${start + 260 < parsed.text.length ? "…" : ""}`);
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
