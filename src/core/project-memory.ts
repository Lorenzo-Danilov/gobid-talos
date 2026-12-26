import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { withMemoryLock } from "./memory-lock.js";
import { containsSecret } from "./secrets.js";
import { clipEnd, collapseSpaces, unquote } from "./text.js";

export const MEMORY_INDEX = "MEMORY.md";
export const MEMORY_TYPES = ["user", "feedback", "project", "reference"] as const;
export type MemoryType = (typeof MEMORY_TYPES)[number];

export const MAX_INDEX_LINES = 200;
const MAX_INDEX_CHARS = 25_000;
export const MAX_INDEX_HOOK_CHARS = 150;
const MAX_INDEX_LINE_CHARS = 220;

export const MAX_BODY_CHARS = 512_000;
const NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export interface MemoryProvenance {
  readonly source?: string;
  readonly created?: string;
  readonly updated?: string;
  readonly supersedes?: readonly string[];
  readonly supersededBy?: string;
}

export interface MemoryEntry extends MemoryProvenance {
  readonly name: string;
  readonly description: string;
  readonly type: MemoryType | "";
  readonly body: string;
  readonly file: string;
}

export interface SaveMemoryInput {
  readonly createOnly?: boolean;
  readonly name: string;
  readonly description: string;
  readonly type: string;
  readonly body: string;
  readonly title?: string;
  readonly hook?: string;
  readonly source?: string;
  readonly supersedes?: readonly string[];
  readonly today?: string;
}

export interface SaveMemoryResult {
  readonly file: string;
  readonly created: boolean;
  readonly indexLine: string;
  readonly warnings: readonly string[];
  readonly superseded: readonly string[];
}

export class MemoryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MemoryError";
  }
}

export function isMemoryType(value: string): value is MemoryType {
  return (MEMORY_TYPES as readonly string[]).includes(value);
}

type ParsedMemory = { name: string; description: string; type: MemoryType | ""; body: string } & MemoryProvenance;

export function parseMemoryFile(raw: string): ParsedMemory {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(raw);
  if (!m) return { name: "", description: "", type: "", body: raw.trim() };
  let name = "";
  let description = "";
  let type = "";
  const meta: { -readonly [K in keyof MemoryProvenance]: MemoryProvenance[K] } = {};
  let inMetadata = false;
  for (const line of (m[1] ?? "").split(/\r?\n/)) {
    const kv = /^(\s*)([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line);
    if (!kv) continue;
    const nested = (kv[1] ?? "").length > 0;
    const key = (kv[2] ?? "").toLowerCase();
    const value = unquote((kv[3] ?? "").trim());
    if (!nested) inMetadata = key === "metadata" && !value;
    if (nested && !inMetadata) continue;
    if (!nested && key === "name") name = value;
    else if (!nested && key === "description") description = value;
    else if (key === "type") type = value;
    else if (key === "source" && value) meta.source = value;
    else if (key === "created" && DATE_RE.test(value)) meta.created = value;
    else if (key === "updated" && DATE_RE.test(value)) meta.updated = value;
    else if (key === "superseded_by" && NAME_RE.test(value)) meta.supersededBy = value;
    else if (key === "supersedes") {
      const names = value.replace(/^\[|\]$/g, "").split(",").map((v) => unquote(v.trim())).filter((v) => NAME_RE.test(v));
      if (names.length) meta.supersedes = names;
    }
  }
  return { name, description, type: isMemoryType(type) ? type : "", body: (m[2] ?? "").trim(), ...meta };
}

function memoryYamlValue(value: string): string {
  return /^[\s"'>|&*!%@`#-]|: |\s#|^$/.test(value) ? JSON.stringify(value) : value;
}

export function renderMemoryFile(entry: { name: string; description: string; type: MemoryType; body: string } & MemoryProvenance): string {
  return [
    "---",
    `name: ${entry.name}`,
    `description: ${memoryYamlValue(entry.description)}`,
    "metadata:",
    `  type: ${entry.type}`,
    ...(entry.source ? [`  source: ${memoryYamlValue(entry.source)}`] : []),
    ...(entry.created ? [`  created: ${entry.created}`] : []),
    ...(entry.updated ? [`  updated: ${entry.updated}`] : []),
    ...(entry.supersedes?.length ? [`  supersedes: [${entry.supersedes.join(", ")}]`] : []),
    ...(entry.supersededBy ? [`  superseded_by: ${entry.supersededBy}`] : []),
    "---",
    "",
    entry.body.trim(),
    "",
  ].join("\n");
}

function writeAtomic(file: string, text: string): void {
  const temp = `${file}.${process.pid}.${Date.now().toString(36)}.tmp`;
  writeFileSync(temp, text, "utf8");
  renameSync(temp, file);
}

function memoryFile(dir: string, name: string): string {
  return join(dir, `${name}.md`);
}

export function readMemoryIndex(dir: string): string {
  if (!dir) return "";
  try { return readFileSync(join(dir, MEMORY_INDEX), "utf8"); } catch { return ""; }
}

export function listMemories(dir: string): readonly MemoryEntry[] {
  if (!dir || !existsSync(dir)) return [];
  let files: string[];
  try { files = readdirSync(dir); } catch { return []; }
  return files
    .filter((f) => f.toLowerCase().endsWith(".md") && f !== MEMORY_INDEX)
    .sort()
    .flatMap((f) => {
      try {
        const parsed = parseMemoryFile(readFileSync(join(dir, f), "utf8"));
        return [{ ...parsed, name: parsed.name || f.replace(/\.md$/i, ""), file: f }];
      } catch {
        return [];
      }
    });
}

export function readMemory(dir: string, name: string): MemoryEntry | undefined {
  const slug = collapseSpaces(name).replace(/\.md$/i, "");
  if (!dir || !NAME_RE.test(slug)) return undefined;
  const file = memoryFile(dir, slug);
  if (!existsSync(file)) return undefined;
  const parsed = parseMemoryFile(readFileSync(file, "utf8"));
  return { ...parsed, name: parsed.name || slug, file: `${slug}.md` };
}

function titleFromName(name: string): string {
  const words = name.split("-").join(" ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function indexLineFor(name: string, title: string, hook: string): string {
  return `- [${title.replace(/[[\]]/g, "")}](${name}.md) — ${clipEnd(hook, MAX_INDEX_HOOK_CHARS)}`;
}

function referencesFile(line: string, name: string): boolean {
  return line.includes(`](${name}.md)`);
}

export function upsertIndexLine(index: string, name: string, line: string): string {
  const lines = index.split(/\r?\n/);
  while (lines.length && lines.at(-1) === "") lines.pop();
  const at = lines.findIndex((l) => referencesFile(l, name));
  const next = at >= 0
    ? lines.flatMap((l, i) => (i === at ? [line] : referencesFile(l, name) ? [] : [l]))
    : [...lines, line];
  return `${next.join("\n")}\n`;
}

export function removeIndexLine(index: string, name: string): string {
  const lines = index.split(/\r?\n/).filter((l) => !referencesFile(l, name));
  while (lines.length && lines.at(-1) === "") lines.pop();
  return lines.length ? `${lines.join("\n")}\n` : "";
}

export { containsSecret };

const RELATIVE_DATE_RE = /\b(oggi|ieri|domani|stamattina|stasera|settimana (?:scorsa|prossima)|mese (?:scorso|prossimo)|today|yesterday|tomorrow|next week|last week)\b/i;

function linkedNames(body: string): readonly string[] {
  return [...body.matchAll(/\[\[([^\]]+)\]\]/g)].map((m) => collapseSpaces(m[1] ?? ""));
}

export function saveMemory(dir: string, input: SaveMemoryInput): SaveMemoryResult {
  if (!dir) throw new MemoryError("memoria disattivata (TALOS_AUTO_MEMORY=0)");
  const name = collapseSpaces(input.name).replace(/\.md$/i, "");
  if (!NAME_RE.test(name) || name.length > 64) {
    throw new MemoryError(`nome non valido "${name}": usa uno slug kebab-case (a-z, 0-9, trattini), max 64 caratteri`);
  }
  const description = collapseSpaces(input.description);
  if (!description) throw new MemoryError("description mancante: una riga che dica quando la memoria e' rilevante");
  if (description.length > 300) throw new MemoryError("description troppo lunga: tienila sotto i 300 caratteri");
  const type = collapseSpaces(input.type);
  if (!isMemoryType(type)) throw new MemoryError(`type non valido "${type}": usa ${MEMORY_TYPES.join(" | ")}`);
  const body = String(input.body ?? "").trim();
  if (!body) throw new MemoryError("corpo vuoto: scrivi il fatto da ricordare");
  if (body.length > MAX_BODY_CHARS) throw new MemoryError(`corpo troppo lungo (max ${MAX_BODY_CHARS} caratteri): dividi in più memorie`);
  const title = collapseSpaces(input.title ?? "") || titleFromName(name);
  const hook = collapseSpaces(input.hook ?? "") || description;
  const source = collapseSpaces(input.source ?? "");
  if (source.length > 300) throw new MemoryError("source troppo lunga: tienila sotto i 300 caratteri");
  const supersedes = [...new Set((input.supersedes ?? []).map((n) => collapseSpaces(n).replace(/\.md$/i, "")))].filter((n) => n !== name);
  const badSlug = supersedes.find((n) => !NAME_RE.test(n));
  if (badSlug !== undefined) throw new MemoryError(`supersedes non valido "${badSlug}": usa gli slug delle memorie`);
  const secretField = ([["name", name], ["description", description], ["title", title], ["hook", hook], ["source", source], ["body", body]] as const)
    .find(([, value]) => containsSecret(value));
  if (secretField) {
    throw new MemoryError(`il campo ${secretField[0]} sembra contenere un segreto (chiave API, token, chiave privata): non salvarlo in memoria`);
  }

  const warnings: string[] = [];
  if ((type === "feedback" || type === "project") && !(/\*\*Why:\*\*/i.test(body) && /\*\*How to apply:\*\*/i.test(body))) {
    warnings.push(`per type=${type} il corpo dovrebbe avere le righe **Why:** e **How to apply:**`);
  }
  if (hook.length > MAX_INDEX_HOOK_CHARS) {
    warnings.push(`gancio dell'indice accorciato a ${MAX_INDEX_HOOK_CHARS} caratteri: passa un hook breve, il dettaglio resta nel file`);
  }
  if (RELATIVE_DATE_RE.test(body)) warnings.push("il corpo contiene date relative: convertile in date assolute (AAAA-MM-GG)");
  const missing = linkedNames(body).filter((n) => n !== name && !existsSync(memoryFile(dir, n)));
  if (missing.length) warnings.push(`link a memorie inesistenti: ${missing.map((n) => `[[${n}]]`).join(", ")}`);

  const today = input.today && DATE_RE.test(input.today) ? input.today : new Date().toISOString().slice(0, 10);
  mkdirSync(dir, { recursive: true });
  return withMemoryLock(dir, () => {
    const file = memoryFile(dir, name);
    const previous = existsSync(file) ? parseMemoryFile(readFileSync(file, "utf8")) : undefined;
    if (input.createOnly && previous) throw new MemoryError("memoria già esistente: importazione senza sovrascrittura");
    const indexLine = indexLineFor(name, title, hook);
    writeAtomic(file, renderMemoryFile({
      name, description, type, body, ...(source ? { source } : previous?.source ? { source: previous.source } : {}),
      created: previous?.created ?? today, updated: today, ...(supersedes.length ? { supersedes } : {}),
    }));
    const superseded: string[] = [];
    let index = reconcileIndex(dir, readMemoryIndex(dir));
    for (const old of supersedes) {
      const oldFile = memoryFile(dir, old);
      if (!existsSync(oldFile)) { warnings.push(`supersedes: la memoria ${old} non esiste`); continue; }
      const entry = parseMemoryFile(readFileSync(oldFile, "utf8"));
      const oldType = isMemoryType(entry.type) ? entry.type : type;
      writeAtomic(oldFile, renderMemoryFile({ ...entry, name: entry.name || old, type: oldType, supersededBy: name, updated: today }));
      index = removeIndexLine(index, old);
      superseded.push(old);
    }
    writeAtomic(join(dir, MEMORY_INDEX), upsertIndexLine(index, name, indexLine));
    return { file, created: !previous, indexLine, warnings, superseded };
  });
}

export function reconcileIndex(dir: string, index: string): string {
  if (!dir || !existsSync(dir)) return index;
  const entries = listMemories(dir);
  const names = new Set(entries.map((e) => e.file.replace(/\.md$/i, "")));
  let out = index.split(/\r?\n/).filter((line) => {
    const ref = /\]\(([^)]+)\.md\)/.exec(line)?.[1];
    return ref === undefined || names.has(ref);
  }).join("\n");
  for (const entry of entries) {
    const slug = entry.file.replace(/\.md$/i, "");
    if (entry.supersededBy || out.includes(`](${slug}.md)`)) continue;
    out = upsertIndexLine(out, slug, indexLineFor(slug, titleFromName(slug), collapseSpaces(entry.description) || slug));
  }
  return out.trim() ? `${out.replace(/\s+$/, "")}\n` : "";
}

export function repairMemoryIndex(dir: string): boolean {
  if (!dir || !existsSync(dir)) return false;
  return withMemoryLock(dir, () => {
    const index = readMemoryIndex(dir);
    const fixed = reconcileIndex(dir, index);
    if (fixed === index) return false;
    writeAtomic(join(dir, MEMORY_INDEX), fixed);
    return true;
  });
}

export function deleteMemory(dir: string, name: string): boolean {
  const slug = collapseSpaces(name).replace(/\.md$/i, "");
  if (!dir || !NAME_RE.test(slug) || !existsSync(dir)) return false;
  return withMemoryLock(dir, () => {
    const file = memoryFile(dir, slug);
    const index = readMemoryIndex(dir);
    const hadLine = index.split(/\r?\n/).some((l) => referencesFile(l, slug));
    const existed = existsSync(file);
    if (existed) unlinkSync(file);
    if (hadLine || existed) writeAtomic(join(dir, MEMORY_INDEX), reconcileIndex(dir, removeIndexLine(index, slug)));
    return existed || hadLine;
  });
}

export function clipLine(line: string): string {
  return clipEnd(line, MAX_INDEX_LINE_CHARS);
}

function shownIndex(index: string, maxLines: number): { readonly kept: readonly string[]; readonly total: number } {
  const lines = index.replace(/\s+$/, "").split(/\r?\n/);
  const shown = Math.min(lines.length, maxLines);
  const fits = lines.slice(0, shown)
    .reduce((sum, line) => sum + Math.min(line.length, MAX_INDEX_LINE_CHARS) + 1, 0) <= MAX_INDEX_CHARS;
  const cap = fits ? MAX_INDEX_LINE_CHARS : Math.max(80, Math.floor(MAX_INDEX_CHARS / shown) - 1);
  const kept: string[] = [];
  let size = 0;
  for (const raw of lines) {
    const line = clipEnd(raw, cap);
    if (kept.length >= maxLines || size + line.length + 1 > MAX_INDEX_CHARS) break;
    kept.push(line);
    size += line.length + 1;
  }
  return { kept, total: lines.length };
}

export function indexOverflow(index: string): { readonly hidden: number; readonly total: number } | undefined {
  const { kept, total } = shownIndex(index, MAX_INDEX_LINES);
  return total > kept.length ? { hidden: total - kept.length, total } : undefined;
}

export function truncatedIndex(index: string, maxLines = MAX_INDEX_LINES): string {
  const { kept, total } = shownIndex(index, maxLines);
  const hidden = total - kept.length;
  if (!hidden) return kept.join("\n");
  const reason = kept.length >= maxLines
    ? `troncato a ${maxLines} righe`
    : `troncato a ${kept.length} righe su ${total} (limite di ${MAX_INDEX_CHARS} caratteri)`;
  return `${kept.join("\n")}\n\n> MEMORY.md ${reason}: ${hidden} righe non mostrate. Le altre memorie si trovano con memory_read e query; accorcia le righe o accorpa le memorie.`;
}
