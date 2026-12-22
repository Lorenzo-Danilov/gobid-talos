import { basename, extname } from "node:path";
import { highlightCode, type CodePainter, type CodeToken } from "./code-highlight.js";

export interface CodeRange { readonly start: number; readonly end: number }
export interface CodePiece extends CodeRange { readonly kind: CodeToken; readonly text: string }
export interface ChangedLine { readonly kind: "eq" | "add" | "del"; readonly line: string }

const PROSE = new Set(["", "md", "mdx", "markdown", "txt", "log", "csv", "tsv", "rst", "lock"]);
const NAMED_LANGUAGES = new Set(["dockerfile", "makefile"]);
const MIN_SHARED = 0.4;
const WORD = /[\p{L}\p{N}_$]/u;

export function diffLanguage(path: string): string | undefined {
  const name = basename(path.replace(/\\/g, "/")).toLowerCase();
  if (NAMED_LANGUAGES.has(name)) return name;
  const extension = extname(name).slice(1);
  return PROSE.has(extension) ? undefined : extension;
}

export function codePieces(line: string, language: string | undefined): readonly CodePiece[] {
  if (!language) return [{ kind: "text", start: 0, end: line.length, text: line }];
  const pieces: CodePiece[] = [];
  let start = 0;
  highlightCode(line, language, (kind, text) => {
    pieces.push({ kind, start, end: start + text.length, text });
    start += text.length;
    return "";
  });
  return pieces;
}

export function paintCode(pieces: readonly CodePiece[], visible: CodeRange, paint: CodePainter,
  changed?: CodeRange, mark: (text: string) => string = text => text): string {
  const slice = (piece: CodePiece, start: number, end: number): string => {
    const from = Math.max(piece.start, start, visible.start), to = Math.min(piece.end, end, visible.end);
    return to > from ? paint(piece.kind, piece.text.slice(from - piece.start, to - piece.start)) : "";
  };
  return pieces.map(piece => {
    if (!changed) return slice(piece, 0, Infinity);
    const inside = slice(piece, changed.start, changed.end);
    return slice(piece, 0, changed.start) + (inside ? mark(inside) : "") + slice(piece, changed.end, Infinity);
  }).join("");
}

export function changedRanges(before: string, after: string): readonly [CodeRange, CodeRange] | undefined {
  const limit = Math.min(before.length, after.length);
  let start = 0;
  while (start < limit && before[start] === after[start]) start++;
  let tail = 0;
  while (tail < limit - start && before[before.length - tail - 1] === after[after.length - tail - 1]) tail++;
  const shared = (before.slice(0, start) + before.slice(before.length - tail)).replace(/\s/g, "").length;
  const longest = Math.max(before.replace(/\s/g, "").length, after.replace(/\s/g, "").length);
  if (!longest || shared / longest < MIN_SHARED) return undefined;
  while (start > 0 && WORD.test(before[start - 1]!) && (WORD.test(before[start] ?? "") || WORD.test(after[start] ?? ""))) start--;
  while (tail > 0 && WORD.test(before[before.length - tail]!)
    && (WORD.test(before[before.length - tail - 1] ?? "") || WORD.test(after[after.length - tail - 1] ?? ""))) tail--;
  return [{ start, end: Math.max(start, before.length - tail) }, { start, end: Math.max(start, after.length - tail) }];
}

export function pairedChanges(rows: readonly ChangedLine[]): ReadonlyMap<number, CodeRange> {
  const out = new Map<number, CodeRange>();
  let index = 0;
  while (index < rows.length) {
    const removed = index;
    while (rows[index]?.kind === "del") index++;
    const added = index;
    while (added > removed && rows[index]?.kind === "add") index++;
    const count = added - removed;
    if (count && index - added === count) for (let pair = 0; pair < count; pair++) {
      const ranges = changedRanges(rows[removed + pair]!.line, rows[added + pair]!.line);
      if (!ranges) continue;
      out.set(removed + pair, ranges[0]);
      out.set(added + pair, ranges[1]);
    }
    if (index === removed) index++;
  }
  return out;
}
