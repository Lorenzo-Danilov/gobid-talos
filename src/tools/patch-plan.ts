import { indentAdapter } from "./edit-indent.js";
import { dominantEol, lineKey, plain, textLines, type TextLine } from "./edit-match.js";
import { PatchError, type PatchChunk } from "./patch-format.js";

export interface PlannedEdit { readonly old_string: string; readonly new_string: string }
export interface PlannedFile { readonly result: string; readonly edits: readonly PlannedEdit[] }
export class PatchMissing extends PatchError { constructor(message: string, readonly wanted: string) { super(message); } }

interface Region { readonly start: number; readonly end: number; readonly lines: readonly string[] }
interface Found { readonly hits: readonly number[]; readonly level: number }

const SHOWN_HITS = 5;
const INDENT_LEVEL = 3;
const LEVELS: readonly ((line: string) => string)[] = [line => line, line => line.trimEnd(), line => plain(line).trimEnd(), lineKey];
const raw = (line: TextLine): string => line.text + line.eol;

export function planChunks(cur: string, chunks: readonly PatchChunk[]): PlannedFile {
  const all = textLines(cur), body = all.at(-1)!.text === "" ? all.slice(0, -1) : all, eol = dominantEol(cur);
  const regions: Region[] = [];
  let cursor = 0;
  for (const [index, chunk] of chunks.entries()) {
    const label = chunks.length > 1 ? `sezione ${index + 1}: ` : "", region = locate(body, chunk, cursor, eol, label);
    cursor = region.end;
    const changed = withoutUnchanged(body, region);
    if (changed.start === changed.end && !changed.lines.length) continue;
    if (regions.some(other => changed.start < other.end && other.start < changed.end)) throw new PatchError(`${label}modifica righe gia' cambiate da un'altra sezione`);
    regions.push(changed);
  }
  return asEdits(body.map(raw), [...regions].sort((a, b) => a.start - b.start));
}

function find(body: readonly TextLine[], wanted: readonly string[], from: number): Found {
  for (const [level, read] of LEVELS.entries()) {
    const keys = wanted.map(read), hits: number[] = [];
    for (let at = from; at + keys.length <= body.length; at += 1) if (keys.every((key, index) => read(body[at + index]!.text) === key)) hits.push(at);
    if (hits.length) return { hits, level };
  }
  return { hits: [], level: 0 };
}

function afterContexts(body: readonly TextLine[], contexts: readonly string[], from: number, label: string): number {
  return contexts.reduce((start, context) => {
    const direct = find(body, [context], start).hits[0] ?? find(body, [context], 0).hits[0];
    if (direct !== undefined) return direct;
    const key = lineKey(context), partial = body.flatMap((line, index) => lineKey(line.text).startsWith(key) ? [index] : []);
    if (partial.length !== 1) throw new PatchMissing(`${label}riga dopo @@ ${partial.length ? "presente in piu' punti" : "non trovata"}: ${context.trim()}`, context);
    return partial[0]!;
  }, from);
}

function locate(body: readonly TextLine[], chunk: PatchChunk, cursor: number, eol: string, label: string): Region {
  const from = afterContexts(body, chunk.contexts, cursor, label), lines = [...chunk.lines];
  const wantedOf = (): readonly string[] => lines.filter(line => line.mark !== "+").map(line => line.text);
  if (!wantedOf().length) {
    if (chunk.contexts.length && !chunk.atEnd) throw new PatchError(`${label}aggiunge righe senza dire dove: includi almeno una riga vicina gia' presente, con uno spazio davanti`);
    return replaced(body, body.length, body.length, lines.map(line => line.text), eol);
  }
  let found = search(body, wantedOf(), from, chunk.atEnd);
  while (!found.hits.length && lines.length > 1 && lines.at(-1)!.mark === " " && !lines.at(-1)!.text.trim()) {
    lines.pop();
    if (wantedOf().length) found = search(body, wantedOf(), from, chunk.atEnd);
  }
  const wanted = wantedOf(), [start] = found.hits;
  if (start === undefined) throw new PatchMissing(`${label}testo da cambiare non trovato`, wanted.join("\n"));
  if (found.hits.length > 1 && !chunk.contexts.length) {
    throw new PatchError(`${label}il testo e' presente in ${found.hits.length} punti (righe ${found.hits.slice(0, SHOWN_HITS).map(hit => hit + 1).join(", ")}): aggiungi righe di contesto oppure una riga @@ con la funzione o la classe`);
  }
  const matched = body.slice(start, start + wanted.length), written = lines.filter(line => line.mark === "+").map(line => line.text);
  const adapt = found.level === INDENT_LEVEL ? indentAdapter(wanted, matched.map(line => line.text), written, body.map(line => line.text)) : (line: string): string | undefined => line;
  let used = 0;
  const next = lines.flatMap((line): readonly (string | TextLine)[] => {
    if (line.mark === "-") { used += 1; return []; }
    if (line.mark === " ") return [matched[used++]!];
    const text = adapt(line.text);
    if (text === undefined) throw new PatchMissing(`${label}i rientri non corrispondono a quelli del file`, wanted.join("\n"));
    return [text];
  });
  return replaced(body, start, start + wanted.length, next, eol);
}

function search(body: readonly TextLine[], wanted: readonly string[], from: number, atEnd: boolean): Found {
  const ahead = find(body, wanted, from), found = ahead.hits.length ? ahead : find(body, wanted, 0), last = body.length - wanted.length;
  return atEnd && found.hits.includes(last) ? { ...found, hits: [last] } : found;
}

function replaced(body: readonly TextLine[], from: number, end: number, next: readonly (string | TextLine)[], eol: string): Region {
  const open = from === body.length && body.length > 0 && !body.at(-1)!.eol, start = open ? from - 1 : from;
  const lines = [...(open ? [body.at(-1)!] : []), ...next].map(line => typeof line === "string" ? { text: line, eol } : line);
  const lastEol = end < body.length || !body.length ? eol : body.at(-1)!.eol;
  return { start, end, lines: lines.map((line, index) => line.text + (index < lines.length - 1 || end < body.length ? line.eol || eol : lastEol)) };
}

function withoutUnchanged(body: readonly TextLine[], region: Region): Region {
  let { start, end } = region, first = 0, last = region.lines.length;
  while (start < end && first < last && raw(body[start]!) === region.lines[first]) { start += 1; first += 1; }
  while (end > start && last > first && raw(body[end - 1]!) === region.lines[last - 1]) { end -= 1; last -= 1; }
  return { start, end, lines: region.lines.slice(first, last) };
}

function asEdits(body: readonly string[], regions: readonly Region[]): PlannedFile {
  let work = body, shift = 0;
  const edits = regions.map(region => {
    const start = region.start + shift, end = region.end + shift, [from, to] = uniqueRange(work, start, end);
    const edit = { old_string: work.slice(from, to).join(""), new_string: [...work.slice(from, start), ...region.lines, ...work.slice(end, to)].join("") };
    work = [...work.slice(0, start), ...region.lines, ...work.slice(end)];
    shift += region.lines.length - (region.end - region.start);
    return edit;
  });
  return { result: work.join(""), edits };
}

function uniqueRange(work: readonly string[], start: number, end: number): readonly [number, number] {
  const text = work.join("");
  let from = start, to = end;
  const repeated = (): boolean => { const old = work.slice(from, to).join(""); return !old || text.indexOf(old) !== text.lastIndexOf(old); };
  while (repeated() && (from > 0 || to < work.length)) {
    if (from > 0) from -= 1;
    if (to < work.length && repeated()) to += 1;
  }
  return [from, to];
}
