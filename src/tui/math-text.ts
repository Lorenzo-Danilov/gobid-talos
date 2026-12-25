import { inlineMath, isMathEnvironment } from "./math-unicode.js";

export function looksLikeMath(source: string): boolean {
  const text = source.trim();
  if (!text || /[+\-=<>/*^_\\]$/.test(text) || /^[=<>/*]/.test(text)) return false;
  if (/\\[A-Za-z]{2,}|\\[{}|]/.test(text) || /[\p{L}\p{N})\]}]\^/u.test(text) || /(?<![\p{L}\p{N}_])\p{L}_[\p{L}\p{N}{\\]/u.test(text)) return true;
  if (/^\d/.test(text) && (/\p{L}{2,}/u.test(text) || /^[\d.,]+[kKmMbB](?!\p{L})/u.test(text))) return false;
  if (/\p{L}{4,}/u.test(text) || /[;"&|]/.test(text)) return false;
  return /^\p{L}'?$/u.test(text) || /^\p{L}'?\([^()]+\)$/u.test(text)
    || /[\p{L}\p{N})\]]\s*[+\-=<>/*]\s*[-+\p{L}\p{N}([]/u.test(text) && /\p{L}|=/u.test(text);
}

const INLINE = /(`+)[^]*?\1|\]\([^()\s]*\)|\\\((.+?)\\\)|\\\[(.+?)\\\]|\\[^]|(?<![\p{L}\p{N}_$/:])\$\$([^$]+)\$\$(?!\$)|(?<![\p{L}\p{N}_$/:=])\$(?![\s$])([^$`]*[^$`\s])\$(?![\p{L}\p{N}_$({])/gu;
const FIRST_MARK = 0xe000, MARKS = 0x18ff, MARK = /([\u{e000}-\u{f8ff}])/u;

export interface ProtectedMath { readonly text: string; readonly formulas: readonly string[] }

export function protectMath(text: string): ProtectedMath {
  if (!/\$|\\[([]/.test(text) || MARK.test(text)) return { text, formulas: [] };
  const formulas: string[] = [];
  const marked = text.replace(INLINE, (whole: string, _code: unknown, round?: string, square?: string, double?: string, single?: string) => {
    const source = round ?? square ?? double ?? single;
    if (source === undefined || !looksLikeMath(source) || square && /^\s*\p{L}\s*$/u.test(square) || formulas.length >= MARKS) return whole;
    formulas.push(inlineMath(source) ?? whole);
    return String.fromCharCode(FIRST_MARK + formulas.length - 1);
  });
  return { text: marked, formulas };
}

export function splitMath(text: string, formulas: readonly string[]): readonly { readonly text: string; readonly math: boolean }[] {
  return text.split(MARK).filter(Boolean).map(part => {
    const formula = MARK.test(part) ? formulas[part.charCodeAt(0) - FIRST_MARK] : undefined;
    return formula === undefined ? { text: part, math: false } : { text: formula, math: true };
  });
}

export interface MathBlock { readonly source: string; readonly end: number; readonly tail: string }
const BLOCK_LINES = 80;

export function mathBlock(lines: readonly string[], start: number): MathBlock | undefined {
  const first = lines[start]!.trim(), environment = /^\\begin\{([A-Za-z]+\*?)\}/.exec(first)?.[1];
  const open = first.startsWith("$$") ? "$$" : first.startsWith("\\[") ? "\\[" : "";
  if (!open && !(environment && isMathEnvironment(environment))) return undefined;
  const close = open === "$$" ? "$$" : open ? "\\]" : `\\end{${environment}}`;
  let body = "";
  for (let index = start; index < Math.min(lines.length, start + BLOCK_LINES); index++) {
    const text = index === start ? first.slice(open.length) : lines[index]!.trim();
    if (index > start && (!text || text.startsWith("```"))) return undefined;
    const at = text.indexOf(close);
    if (at < 0) { body += text + "\n"; continue; }
    const tail = text.slice(at + close.length).trim();
    if (tail && !/^[.,;:]$/.test(tail)) return undefined;
    const source = body + text.slice(0, at) + (open ? "" : close);
    return looksLikeMath(source) || environment ? { source, end: index, tail } : undefined;
  }
  return undefined;
}
