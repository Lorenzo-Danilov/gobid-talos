import { stripVTControlCharacters } from "node:util";

const CONTROL = /[\x00-\x09\x0b-\x1f\x7f-\x9f]/;
const COLOURS = /\x1b\[(?:\d{1,4}(?:;\d{0,4})*)?m/g;

export function plainText(value: string): string {
  if (!CONTROL.test(value)) return value;
  const uncoloured = value.replace(COLOURS, "");
  if (!CONTROL.test(uncoloured)) return uncoloured;
  return stripVTControlCharacters(value).replace(/\r\n?/g, "\n")
    .replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, "").replace(/\t/g, "    ");
}

const LEADING_STYLE = /(?:\s|\x1b\[[0-9;]*m)*/y;

export function isBlankText(value: string): boolean {
  LEADING_STYLE.lastIndex = 0;
  LEADING_STYLE.test(value);
  const at = LEADING_STYLE.lastIndex;
  if (at >= value.length) return true;
  const code = value.charCodeAt(at);
  return (code < 32 || code >= 127 && code <= 159) && !plainText(value).trim();
}

export function overlayRow(backdrop: string, left: number, box: string, boxWidth: number, width: number, face: string): string {
  const right = left + boxWidth, end = Math.max(right, width - 1);
  let before = "", after = "", style = "", column = 0, beforeWidth = 0, opened = false;
  const open = (): void => { if (!opened) { after += style; opened = true; } };
  outer: for (const part of backdrop.split(ansiParts)) {
    if (!part) continue;
    if (part.startsWith("\x1b")) {
      if (!part.startsWith("\x1b[")) continue;
      style = /^\x1b\[0?m/.test(part) ? part : style + part;
      if (column < left) before += part; else if (opened) after += part;
      continue;
    }
    for (const { segment } of graphemes.segment(part)) {
      const size = cellWidth(segment);
      if (column >= end) break outer;
      if (column + size <= left) { before += segment; beforeWidth += size; }
      else if (column < left) { before += " ".repeat(left - column); beforeWidth = left; }
      else if (column >= right && column + size <= end) { open(); after += segment; }
      else if (column < right && column + size > right) { open(); after += " ".repeat(column + size - right); }
      column += size;
    }
  }
  return face + before + "\x1b[0m" + face + " ".repeat(Math.max(0, left - beforeWidth)) + "\x1b[0m" + box + face + after + "\x1b[0m";
}

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const printableAscii = /^[\x20-\x7e]*$/;
const singleCells = /^[\x20-\x7e\xa0-\xac\xae-\xff\u2026\u2212\u2500-\u257f]*$/;
const ansi = /\x1b\[[0-9;]*m|\x1b\][\s\S]*?(?:\x07|\x1b\\)/g;
const ansiParts = new RegExp(`(${ansi.source})`, "g");

function cellWidth(s: string): number {
  const cp = s.codePointAt(0) ?? 0;
  if (/^[\p{Mark}\p{Cf}]+$/u.test(s) || cp < 32) return 0;
  if (/\p{Emoji_Presentation}|\p{Regional_Indicator}/u.test(s)) return 2;
  if (/\p{Extended_Pictographic}/u.test(s) && /[\ufe0f\u200d]/u.test(s)) return 2;
  return cp >= 0x1100 && (cp <= 0x115f || cp === 0x2329 || cp === 0x232a ||
    (cp >= 0x2e80 && cp <= 0xa4cf && cp !== 0x303f) ||
    (cp >= 0xac00 && cp <= 0xd7a3) || (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe10 && cp <= 0xfe19) || (cp >= 0xfe30 && cp <= 0xfe6f) ||
    (cp >= 0xff00 && cp <= 0xff60) || (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x20000 && cp <= 0x3fffd)) ? 2 : 1;
}

export function hasSingleCells(value: string): boolean { return singleCells.test(value); }

export function terminalWidth(value: string): number {
  const clean = plainText(value);
  if (singleCells.test(clean)) return clean.length;
  let width = 0;
  for (const { segment } of graphemes.segment(clean)) width += cellWidth(segment);
  return width;
}

export function exceedsTerminalWidth(value: string, width: number): boolean {
  const clean = plainText(value);
  if (singleCells.test(clean)) return clean.length > 0 && clean.length > width;
  let used = 0;
  for (const { segment } of graphemes.segment(clean)) {
    used += cellWidth(segment);
    if (used > width) return true;
  }
  return false;
}

export function fitLine(value: string, width: number, ellipsis = true): string {
  const max = Math.max(0, Math.floor(width));
  if (!max) return "";
  if (printableAscii.test(value)) {
    if (value.length <= max) return value;
    return value.slice(0, Math.max(0, max - (ellipsis ? 1 : 0)))
      + (ellipsis ? "…" : "") + "\x1b[0m\x1b]8;;\x1b\\";
  }
  if (!exceedsTerminalWidth(value, max)) return value;
  const limit = Math.max(0, max - (ellipsis ? 1 : 0));
  let used = 0;
  let out = "";
  const parts = value.split(ansiParts);
  outer: for (const part of parts) {
    if (part.startsWith("\x1b")) { out += part; continue; }
    if (singleCells.test(part)) {
      if (used + part.length > limit) { out += part.slice(0, limit - used); break; }
      out += part;
      used += part.length;
      continue;
    }
    for (const { segment } of graphemes.segment(part)) {
      const size = cellWidth(segment);
      if (used + size > limit) break outer;
      out += segment;
      used += size;
    }
  }
  return out + (ellipsis ? "…" : "") + "\x1b[0m\x1b]8;;\x1b\\";
}

export function truncateCells(value: string, max: number): string {
  const limit = Math.floor(max);
  if (limit <= 0) return "";
  if (!exceedsTerminalWidth(value, limit)) return value;
  const room = limit > 1 ? limit - 1 : limit;
  let used = 0;
  let out = "";
  outer: for (const part of value.split(ansiParts)) {
    if (part.startsWith("\x1b")) { out += part; continue; }
    if (singleCells.test(part)) {
      if (used + part.length > room) { out += part.slice(0, room - used); break; }
      out += part;
      used += part.length;
      continue;
    }
    for (const { segment } of graphemes.segment(part)) {
      const size = cellWidth(segment);
      if (used + size > room) break outer;
      out += segment;
      used += size;
    }
  }
  return limit > 1 ? out + "…" : out;
}

export function padLine(value: string, width: number): string {
  const fitted = fitLine(value, width);
  return fitted + " ".repeat(Math.max(0, width - terminalWidth(fitted)));
}

export function wrappedLineCount(value: string, width: number): number {
  const max = Math.max(2, width);
  let count = 0;
  for (const line of plainText(value).split("\n")) {
    if (printableAscii.test(line)) { count += Math.max(1, Math.ceil(line.length / Math.floor(max))); continue; }
    count++;
    let used = 0;
    for (const { segment } of graphemes.segment(line)) {
      const size = cellWidth(segment);
      if (used + size > max) { count++; used = 0; }
      used += size;
    }
  }
  return count;
}

export function wrapText(value: string, width: number, wordWrap = false, maxLines = Infinity): string[] {
  const max = Math.max(2, width);
  const lines: string[] = [];
  for (const line of plainText(value).split("\n")) {
    if (lines.length >= maxLines) break;
    if (!wordWrap && printableAscii.test(line)) {
      const chunk = Math.max(1, Math.floor(max));
      if (!line.length) lines.push("");
      for (let i = 0; i < line.length && lines.length < maxLines; i += chunk) lines.push(line.slice(i, i + chunk));
      continue;
    }
    let row = "";
    let used = 0;
    for (const { segment } of graphemes.segment(line)) {
      const size = cellWidth(segment);
      if (used + size > max) {
        const split = wordWrap ? row.lastIndexOf(" ") : -1;
        if (split > 0 && terminalWidth(row.slice(split + 1) + segment) <= max) {
          lines.push(row.slice(0, split).trimEnd());
          row = row.slice(split + 1);
          used = terminalWidth(row);
        } else {
          lines.push(row);
          row = "";
          used = 0;
        }
        if (lines.length >= maxLines) return lines;
        if (wordWrap && !row && segment === " ") continue;
      }
      row += segment;
      used += size;
    }
    lines.push(row);
  }
  return lines;
}

export function oneLine(value: string): string {
  return plainText(value).replace(/\s+/g, " ").trim();
}

export function printableText(value: unknown): string {
  return typeof value === "string" ? plainText(value).replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "") : "";
}

export const flatPlain = (value: string) => plainText(value).replace(/\s+/g, " ").trim();

export const hyperlink = (href: string, text: string) => `\x1b]8;;${href}\x1b\\${text}\x1b]8;;\x1b\\`;

export const spreadRow = (left: string, right: string, width: number) =>
  left + " ".repeat(Math.max(1, width - terminalWidth(left) - terminalWidth(right))) + right;

export function padRight(value: string, width: number): string {
  const pad = width - terminalWidth(value);
  return pad > 0 ? `${value}${" ".repeat(pad)}` : value;
}
