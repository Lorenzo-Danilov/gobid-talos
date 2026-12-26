import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { TuiTheme } from "./branding.js";
import { hasSingleCells, plainText, terminalWidth } from "./terminal-text.js";
import { themeChat } from "./chat-accents.js";
import { FILE_TOKEN, isFileReference } from "./file-references.js";
import { protectMath, splitMath } from "./math-text.js";

interface Span { text: string; reading?: "term" | "percentage"; bold?: boolean; italic?: boolean; code?: boolean; math?: boolean; strike?: boolean; href?: string; file?: string }
const markdownToken = /\\([\\`*_{}\[\]()#+\-.!|>~])|(`+)([\s\S]*?)\2|\*\*(.+?)\*\*|__(.+?)__|\[([^\]]+)\]\((<[^>]+>|(?:[^\s()]|\([^()]*\))+)\)|\*([^*]+)\*|_([^_]+)_|~~(.+?)~~/;
const token = new RegExp(markdownToken.source + "|(" + FILE_TOKEN.source + ")", "gu");

function linkTarget(value: string): string | undefined {
  const target = value.replace(/^<|>$/g, "");
  if (/^talos-next:[A-Za-z0-9%._~!'*-]+$/.test(target)) return target;
  if (/^talos-activities:[A-Za-z0-9._-]+\/[a-f0-9-]+$/.test(target)) return target;
  if (/^(https?:|mailto:|file:)/i.test(target)) return target;
  if (/^[a-z][a-z0-9+.-]*:/i.test(target) && !/^[a-z]:[\\/]/i.test(target)) return undefined;
  return pathToFileURL(resolve(target)).href;
}

function spans(text: string, style: Omit<Span, "text"> = {}): Span[] {
  const out: Span[] = [];
  let offset = 0;
  for (const match of text.matchAll(new RegExp(token))) {
    if (match.index! > offset) out.push({ ...style, text: text.slice(offset, match.index) });
    if (match[1]) out.push({ ...style, text: match[1] });
    else if (match[2]) out.push({ ...style, text: match[3]!, code: true, file: isFileReference(match[3]!) ? match[3] : undefined });
    else if (match[4] || match[5]) out.push(...spans(match[4] ?? match[5]!, { ...style, bold: true }));
    else if (match[6]) out.push(...spans(match[6], isFileReference(match[7]!) && isFileReference(match[6])
      ? { ...style, file: match[7], href: undefined } : { ...style, href: linkTarget(match[7]!) }));
    else if (match[8] || match[9]) out.push(...spans(match[8] ?? match[9]!, { ...style, italic: true }));
    else if (match[10]) out.push(...spans(match[10], { ...style, strike: true }));
    else {
      const text = match[11]!, file = text.replace(/\.+$/, "");
      if (isFileReference(file)) {
        out.push({ ...style, text: file, file });
        if (file.length < text.length) out.push({ ...style, text: text.slice(file.length) });
      } else out.push({ ...style, text });
    }
    offset = match.index! + match[0].length;
  }
  if (offset < text.length) out.push({ ...style, text: text.slice(offset) });
  return out;
}

function sourceSpans(source: string): readonly Span[] {
  const { text, formulas } = protectMath(source), parts = spans(text);
  return formulas.length ? parts.flatMap(part => splitMath(part.text, formulas).map(piece => ({ ...part, ...piece }))) : parts;
}

function readingSpans(parts: readonly Span[]): Span[] {
  const masked = parts.map(part => part.code || part.math || part.href || part.file ? " ".repeat(part.text.length) : part.text).join("");
  const events: {at: number; kind: "term" | "percentage"; active: boolean}[] = [];
  const patterns = [
    ["term", /«[^«»\r\n]+»/gu],
    ["percentage", /(?<![\p{L}\p{N}_])[+−-]?(?:\d{1,3}(?:[., \u00a0\u202f]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)?)[ \u00a0\u202f]*%(?![\p{L}\p{N}_])/gu],
  ] as const;
  for (const [kind, pattern] of patterns) for (const match of masked.matchAll(pattern)) {
    events.push({at: match.index!, kind, active: true}, {at: match.index! + match[0].length, kind, active: false});
  }
  if (!events.length) return [...parts];
  events.sort((a,b) => a.at - b.at || Number(a.active) - Number(b.active));
  const active = {term: false, percentage: false}, out: Span[] = [];
  let cursor = 0, event = 0;
  for (const part of parts) {
    let start = cursor;
    const end = cursor + part.text.length;
    while (start < end) {
      while (events[event] && events[event]!.at <= start) {const current = events[event++]!; active[current.kind] = current.active;}
      const next = Math.min(end, events[event]?.at ?? end);
      const reading = part.code || part.math || part.href || part.file ? undefined : active.percentage ? "percentage" : active.term ? "term" : undefined;
      out.push({...part, text: part.text.slice(start - cursor, next - cursor), reading});
      start = next;
    }
    cursor = end;
  }
  return out;
}

function paintSpan(span: Span, text: string, theme: TuiTheme, textStyle: (s: string) => string): string {
  let out = span.href ? (theme.markdownLink ?? theme.accent)(text)
    : span.file ? (theme.fileReference ? theme.fileReference(text, span.file) : (theme.markdownCode ?? theme.accent)(text))
    : span.code ? (themeChat(theme)?.inlineCode ?? theme.markdownCode ?? theme.accent)(text)
    : span.reading === "term" ? textStyle((theme.markdownTerm ?? theme.accent)(text))
    : span.reading === "percentage" ? textStyle((theme.markdownPercent ?? theme.accent)(text)) : textStyle(text);
  if (span.bold) out = theme.bold(out);
  if (span.italic) out = `\x1b[3m${out}\x1b[23m`;
  if (span.strike) out = `\x1b[9m${out}\x1b[29m`;
  if (span.href) out = `\x1b]8;;${span.href}\x1b\\${out}\x1b]8;;\x1b\\`;
  return out;
}

function buttonSpans(text: string): Span[] {
  const parts = readingSpans(sourceSpans(plainText(text)));
  return parts.map((part, index) => !part.href ? part : { ...part, text:
    (parts[index - 1]?.href === part.href ? "" : "[ ") + part.text
    + (parts[index + 1]?.href === part.href ? "" : " ]") });
}

export function inlineText(text: string): string { return buttonSpans(text).map(span => span.text).join(""); }

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

interface RowEnd { readonly end: number; readonly space: number }

function simpleRow(content: string, start: number, available: number): RowEnd {
  const end = Math.min(content.length, start + Math.floor(available));
  let space = end - 1;
  while (space >= start && content[space] !== " " && content[space] !== "\xa0") space--;
  return { end, space: space < start ? -1 : space };
}

function measuredRow(content: string, start: number, available: number): RowEnd {
  let end = start, cells = 0, space = -1;
  for (const { segment } of graphemes.segment(content.slice(start))) {
    const size = terminalWidth(segment);
    if (cells + size > available) break;
    if (/\s/.test(segment)) space = end;
    cells += size;
    end += segment.length;
  }
  return { end, space };
}

export function wrapInline(text: string, width: number, theme: TuiTheme, hangingIndent = 0,
  textStyle: (s: string) => string = theme.silver, linkButtons = true): readonly string[] {
  const parts = linkButtons ? buttonSpans(text) : readingSpans(sourceSpans(plainText(text)));
  const content = parts.map(span => span.text).join("");
  if (!content) return [""];
  const simple = hasSingleCells(content);
  const out: string[] = [];
  let start = 0;
  while (start < content.length) {
    const indent = out.length ? Math.min(hangingIndent, Math.max(0, width - 2)) : 0;
    const available = Math.max(2, width - indent);
    let { end, space } = simple ? simpleRow(content, start, available) : measuredRow(content, start, available);
    if (end < content.length && space > start) end = space;
    if (end === start) end = start + 1;
    const limit = start + content.slice(start, end).trimEnd().length;
    let cursor = 0;
    let row = " ".repeat(indent);
    for (const part of parts) {
      const a = Math.max(0, start - cursor);
      const b = Math.min(part.text.length, limit - cursor);
      if (b > a) row += paintSpan(part, part.text.slice(a, b), theme, textStyle);
      cursor += part.text.length;
      if (cursor >= limit) break;
    }
    out.push(row);
    start = end;
    while (content[start] === " ") start++;
  }
  return out;
}
