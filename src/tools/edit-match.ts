import type { EditStep } from "./edit-diff.js";
import { indentAdapter } from "./edit-indent.js";

export type EditVia = "exact" | "eol" | "whitespace" | "punctuation" | "spacing" | "indentation" | "edges" | "escapes";

export interface EditMatch {
  readonly result: string;
  readonly via: EditVia;
  readonly note?: string;
  readonly count?: number;
  readonly steps?: readonly EditStep[];
}

export interface TextLine { readonly text: string; readonly eol: string }
interface Span { readonly start: number; readonly end: number; readonly text: string }
interface View { readonly text: string; readonly from: readonly number[]; readonly to: readonly number[] }
interface Tolerance { readonly trailing?: boolean; readonly punctuation?: boolean; readonly spacing?: boolean }
interface Strategy { readonly via: EditVia; readonly ignoring: string; readonly spans: (cur: string, old: string, next: string) => readonly Span[] }

const SHOWN_REPLACEMENTS = 12;
const MIN_WORD_CHARS = 3;
const CLOSEST_LINES = 12;
const CLOSEST_WIDTH = 200;
const CLOSEST_WORK = 400_000;
const CLOSEST_SCORE = 0.5;
const PLAIN: Readonly<Record<string, string>> = {
  "\u2018": "'", "\u2019": "'", "\u201a": "'", "\u201b": "'", "\u201c": '"', "\u201d": '"', "\u201e": '"', "\u201f": '"',
  "\u2010": "-", "\u2011": "-", "\u2012": "-", "\u2013": "-", "\u2014": "-", "\u2015": "-", "\u2212": "-",
  "\u00a0": " ", "\u2002": " ", "\u2003": " ", "\u2009": " ", "\u202f": " ", "\u3000": " ",
};
const ESCAPES: Readonly<Record<string, string>> = { n: "\n", t: "\t", r: "\r", '"': '"', "'": "'", "`": "`", "\\": "\\", "/": "/" };

const isBlank = (char: string | undefined): boolean => char === " " || char === "\t";
const isBreak = (char: string | undefined): boolean => char === "\n" || char === "\r";
export const plain = (text: string): string => text.replace(/[\u00a0\u2002\u2003\u2009\u2010-\u2015\u2018-\u201f\u202f\u2212\u3000]/g, char => PLAIN[char] ?? char);
export const lineKey = (line: string): string => plain(line).trim().replace(/[ \t]+/g, " ");

export function toLF(text: string): string {
  return text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}

export function dominantEol(text: string): "\r\n" | "\n" {
  const crlf = text.split("\r\n").length - 1;
  return crlf > text.split("\n").length - 1 - crlf ? "\r\n" : "\n";
}

export function textLines(text: string): readonly TextLine[] {
  const parts = text.split(/(\r\n|\n|\r)/), lines: TextLine[] = [];
  for (let index = 0; index < parts.length; index += 2) lines.push({ text: parts[index]!, eol: parts[index + 1] ?? "" });
  return lines;
}

function viewOf(text: string, { trailing, punctuation, spacing }: Tolerance): View {
  const out: string[] = [], from: number[] = [], to: number[] = [];
  const push = (char: string, start: number, end: number): void => { out.push(char); from.push(start); to.push(end); };
  let index = 0, indenting = true;
  while (index < text.length) {
    const char = text[index]!;
    if (isBreak(char)) {
      const end = char === "\r" && text[index + 1] === "\n" ? index + 2 : index + 1;
      push("\n", index, end);
      index = end; indenting = true;
      continue;
    }
    const read = punctuation ? PLAIN[char] ?? char : char;
    if (!isBlank(read)) { push(read, index, index + 1); index += 1; indenting = false; continue; }
    let end = index;
    while (end < text.length && isBlank(punctuation ? PLAIN[text[end]!] ?? text[end] : text[end])) end += 1;
    if (!(trailing && (end >= text.length || isBreak(text[end])))) {
      if (spacing && !indenting) push(" ", index, end);
      else for (let at = index; at < end; at += 1) push(punctuation ? PLAIN[text[at]!] ?? text[at]! : text[at]!, at, at + 1);
    }
    index = end;
  }
  return { text: out.join(""), from, to };
}

function positions(text: string, needle: string): readonly number[] {
  const found: number[] = [];
  for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + needle.length)) found.push(at);
  return found;
}

function pastTrailingBlanks(text: string, end: number): number {
  if (isBreak(text[end - 1])) return end;
  let at = end;
  while (isBlank(text[at])) at += 1;
  return at >= text.length || isBreak(text[at]) ? at : end;
}

function rebuilt(region: string, old: string, next: string, eol: string, adapt: (line: string) => string | undefined = line => line): string | undefined {
  const had = textLines(region), before = toLF(old).split("\n"), after = toLF(next).split("\n");
  const shared = Math.min(before.length, after.length);
  let head = 0, tail = 0;
  while (head < shared && before[head] === after[head]) head += 1;
  while (tail < shared - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail += 1;
  const changed = after.slice(head, after.length - tail).map(adapt);
  if (changed.some(line => line === undefined)) return undefined;
  const lines = [...had.slice(0, head), ...changed.map(text => ({ text: text!, eol: "" })), ...had.slice(had.length - tail)];
  return lines.map((line, index) => index === lines.length - 1 ? line.text : line.text + (line.eol || eol)).join("");
}

function exactSpans(cur: string, old: string, next: string): readonly Span[] {
  const text = !isBreakIn(old) && !next.includes("\r") && next.includes("\n") ? next.replace(/\n/g, dominantEol(cur)) : next;
  return positions(cur, old).map(start => ({ start, end: start + old.length, text }));
}

function isBreakIn(text: string): boolean {
  return /[\r\n]/.test(text);
}

function viewSpans(tolerance: Tolerance): Strategy["spans"] {
  return (cur, old, next) => {
    const needle = viewOf(old, tolerance).text;
    if (!needle || tolerance.trailing && !needle.trim()) return [];
    const view = viewOf(cur, tolerance), eol = dominantEol(cur);
    return positions(view.text, needle).map(index => {
      const start = view.from[index]!, last = view.to[index + needle.length - 1]!;
      const end = tolerance.trailing ? pastTrailingBlanks(cur, last) : last;
      return { start, end, text: rebuilt(cur.slice(start, end), old, next, eol)! };
    });
  };
}

function indentationSpans(cur: string, old: string, next: string): readonly Span[] {
  const all = toLF(old).split("\n"), closed = all.length > 1 && all.at(-1) === "";
  const wanted = closed ? all.slice(0, -1) : all, keys = wanted.map(lineKey);
  if ((old.match(/[\p{L}\p{N}_]/gu) ?? []).length < MIN_WORD_CHARS) return [];
  const lines = textLines(cur), found = lines.map(line => lineKey(line.text)), eol = dominantEol(cur);
  const spans: Span[] = [];
  let offset = 0;
  for (let at = 0; at + keys.length <= lines.length;) {
    const matched = lines.slice(at, at + keys.length);
    if (found[at] !== keys[0] || !keys.every((key, index) => found[at + index] === key) || closed && !matched.at(-1)!.eol) {
      offset += lines[at]!.text.length + lines[at]!.eol.length; at += 1;
      continue;
    }
    const length = matched.reduce((sum, line) => sum + line.text.length + line.eol.length, 0);
    const end = offset + length - (closed ? 0 : matched.at(-1)!.eol.length);
    const text = rebuilt(cur.slice(offset, end), old, next, eol, indentAdapter(wanted, matched.map(line => line.text), toLF(next).split("\n"), lines.map(line => line.text)));
    if (text === undefined) return [];
    spans.push({ start: offset, end, text });
    offset += length; at += keys.length;
  }
  return spans;
}

const STRATEGIES: readonly Strategy[] = [
  { via: "exact", ignoring: "", spans: exactSpans },
  { via: "eol", ignoring: " (ignorando CRLF/LF)", spans: viewSpans({}) },
  { via: "whitespace", ignoring: " (ignorando spazi a fine riga)", spans: viewSpans({ trailing: true }) },
  { via: "punctuation", ignoring: " (ignorando virgolette e trattini tipografici)", spans: viewSpans({ trailing: true, punctuation: true }) },
  { via: "spacing", ignoring: " (ignorando gli spazi ripetuti)", spans: viewSpans({ trailing: true, punctuation: true, spacing: true }) },
  { via: "indentation", ignoring: " (ignorando i rientri)", spans: indentationSpans },
];

export const EDIT_HINTS: Readonly<Record<EditVia, string>> = {
  exact: "",
  eol: " (match tollerante CRLF/LF)",
  whitespace: " (match ignorando spazi a fine riga)",
  punctuation: " (match ignorando virgolette e trattini tipografici)",
  spacing: " (match ignorando gli spazi ripetuti)",
  indentation: " (match con i rientri adattati a quelli del file)",
  edges: " (match senza le righe vuote ai bordi)",
  escapes: " (match dopo aver tolto le barre di escape in eccesso)",
};

function applied(cur: string, spans: readonly Span[], via: EditVia): EditMatch {
  const parts: string[] = [];
  let at = 0;
  for (const span of spans) { parts.push(cur.slice(at, span.start), span.text); at = span.end; }
  const result = parts.join("") + cur.slice(at);
  return spans.length === 1 ? { result, via } : { result, via, count: spans.length, steps: replacementSteps(cur, spans) };
}

function replacementSteps(cur: string, spans: readonly Span[]): readonly EditStep[] {
  let before = cur, shift = 0;
  return spans.slice(0, SHOWN_REPLACEMENTS).map(span => {
    const after = before.slice(0, span.start + shift) + span.text + before.slice(span.end + shift), step = { before, after };
    before = after; shift += span.text.length - (span.end - span.start);
    return step;
  });
}

function search(cur: string, old: string, next: string, all: boolean, via?: EditVia): EditMatch | string | undefined {
  for (const strategy of STRATEGIES) {
    const spans = strategy.spans(cur, old, next);
    if (spans.length > 1 && !all) return `errore: old_string presente ${spans.length} volte${strategy.ignoring}, deve essere unica: aggiungi righe di contesto, o usa replace_all per cambiarle tutte`;
    if (spans.length) return applied(cur, spans, via ?? strategy.via);
  }
  return undefined;
}

function withoutEdges(old: string, next: string): readonly [string, string] | undefined {
  const lines = toLF(old).split("\n"), first = lines.findIndex(line => line.trim()), last = lines.findLastIndex(line => line.trim());
  if (first < 0 || first === 0 && last === lines.length - 1) return undefined;
  const after = toLF(next).split("\n"), start = after.findIndex(line => line.trim()), end = after.findLastIndex(line => line.trim());
  const kept = start < 0 ? [] : after.slice(Math.min(first, start), after.length - Math.min(lines.length - 1 - last, after.length - 1 - end));
  return [lines.slice(first, last + 1).join("\n"), kept.join("\n")];
}

function overEscaped(text: string): boolean {
  return /\\[ntr"'`\\/]/.test(text) && !/(?:^|[^\\])(?:\\\\)*"/.test(text) && !(/\\n/.test(text) && text.includes("\n"));
}

function unescaped(text: string): string {
  return text.replace(/\\([ntr"'`\\/])/g, (_whole, char: string) => ESCAPES[char]!);
}

export function findEditMatch(cur: string, old: string, next: string, all = false): EditMatch | string {
  if (old === "") return "errore: old_string vuota";
  const direct = search(cur, old, next, all);
  if (direct) return direct;
  const inner = withoutEdges(old, next), trimmed = inner && search(cur, ...inner, all, "edges");
  if (trimmed) return trimmed;
  const decoded = overEscaped(old) ? search(cur, unescaped(old), overEscaped(next) ? unescaped(next) : next, all, "escapes") : undefined;
  return decoded ?? "errore: old_string non trovata. Il contenuto e' diverso da quello del file: a-capo, rientri, spazi, "
    + "virgolette tipografiche e righe vuote ai bordi sono gia' tollerati. Rileggi il punto da cambiare e copialo da li'.";
}

function words(line: string): ReadonlySet<string> {
  return new Set(lineKey(line).match(/[\p{L}\p{N}_]+/gu) ?? []);
}

function likeness(a: { readonly key: string; readonly words: ReadonlySet<string> }, b: typeof a): number {
  if (a.key === b.key) return 1;
  if (!a.words.size || !b.words.size) return 0;
  let shared = 0;
  for (const word of a.words) if (b.words.has(word)) shared += 1;
  return 2 * shared / (a.words.size + b.words.size);
}

export function closestText(cur: string, old: string): string | undefined {
  const describe = (line: string) => ({ key: lineKey(line), words: words(line) });
  const wanted = toLF(old).split("\n"), first = wanted.findIndex(line => line.trim());
  if (first < 0) return undefined;
  const block = wanted.slice(first, wanted.findLastIndex(line => line.trim()) + 1).map(describe), lines = textLines(cur);
  if (block.length * lines.length > CLOSEST_WORK) return undefined;
  const described = lines.map(line => describe(line.text));
  let best = { at: -1, score: 0 };
  for (let at = 0; at < lines.length; at += 1) {
    const score = block.reduce((sum, line, index) => sum + (described[at + index] ? likeness(line, described[at + index]!) : 0), 0) / block.length;
    if (score > best.score) best = { at, score };
  }
  if (best.score < CLOSEST_SCORE) return undefined;
  const shown = lines.slice(best.at, best.at + Math.min(block.length, CLOSEST_LINES)).map(line => line.text.slice(0, CLOSEST_WIDTH));
  return `Il testo piu' simile e' alle righe ${best.at + 1}-${Math.min(lines.length, best.at + block.length)}:\n${shown.join("\n")}`;
}
