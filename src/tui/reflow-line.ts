import { wrapStyledLine } from "./sidebar-layout.js";
import { fitLine, plainText, terminalWidth } from "./terminal-text.js";

interface Token { readonly text: string; readonly width: number; readonly escape: boolean }

const ESCAPE = /(\x1b\[[0-9;:]*m|\x1b\][\s\S]*?(?:\x07|\x1b\\))/g;
const CLOSE = "\x1b[0m\x1b]8;;\x1b\\";
const HANGING = /^(\s*(?:[│┃┊|▌]\s+)*(?:[•◦▪‣·*+-]\s+|\d{1,3}[.)]\s+)?)/;
const TABLE_COLUMN = /^(\s*\S.*\S {3,})\S/;
const RULE = /^[\s─━═]*[─━═][\s─━═]*$/;

function reflowTokens(value: string): Token[] {
  const out: Token[] = [];
  const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  for (const part of value.split(ESCAPE)) {
    if (!part) continue;
    if (part.startsWith("\x1b")) { out.push({ text: part, width: 0, escape: true }); continue; }
    for (const { segment } of graphemes.segment(part)) out.push({ text: segment, width: terminalWidth(segment), escape: false });
  }
  return out;
}

function activeState(list: readonly Token[], end: number): string {
  let styles = "", link = "";
  for (let index = 0; index < end; index++) {
    const token = list[index]!;
    if (!token.escape) continue;
    if (token.text.startsWith("\x1b]8;")) link = /^\x1b\]8;;(?:\x1b\\|\x07)$/.test(token.text) ? "" : token.text;
    else styles = token.text === "\x1b[0m" || token.text === "\x1b[m" ? "" : styles + token.text;
  }
  return styles + link;
}

function withoutTrailingSpace(list: readonly Token[]): Token[] {
  let end = list.length;
  while (end > 0 && (list[end - 1]!.escape || /^\s$/.test(list[end - 1]!.text))) end--;
  return [...list.slice(0, end), ...list.slice(end).filter(token => token.escape)];
}

function hangingIndent(plain: string, limit: number): number {
  const column = TABLE_COLUMN.exec(plain)?.[1];
  const columnWidth = column ? terminalWidth(column) : 0;
  if (columnWidth > 0 && columnWidth <= limit - 12) return columnWidth;
  const indentWidth = terminalWidth(HANGING.exec(plain)?.[1] ?? "");
  return indentWidth > 0 && indentWidth <= Math.floor(limit / 2) ? indentWidth : 0;
}

export function reflowStyledLine(value: string, width: number): readonly string[] {
  const limit = Math.max(1, width);
  if (terminalWidth(value) <= limit) return [value];
  const plain = plainText(value);
  if (terminalWidth(plain.trimEnd()) <= limit) return [withoutTrailingSpace(reflowTokens(value)).map(token => token.text).join("")];
  if (RULE.test(plain)) return [fitLine(value, limit, false)];
  const indent = " ".repeat(hangingIndent(plain, limit));
  if (limit - indent.length < 8) return wrapStyledLine(value, limit);
  const list = withoutTrailingSpace(reflowTokens(value)), rows: string[] = [];
  let start = 0, prefix = "";
  while (start < list.length) {
    let used = prefix ? indent.length : 0, index = start, lastSpace = -1;
    while (index < list.length) {
      const token = list[index]!;
      if (!token.escape && used + token.width > limit && used > (prefix ? indent.length : 0)) break;
      if (!token.escape && /^\s$/.test(token.text) && used > (prefix ? indent.length : 0)) lastSpace = index;
      used += token.width; index++;
    }
    if (index >= list.length) { rows.push(prefix + list.slice(start).map(token => token.text).join("") + (rows.length ? CLOSE : "")); break; }
    const cut = lastSpace > start ? lastSpace : index;
    rows.push(prefix + list.slice(start, cut).map(token => token.text).join("").replace(/\s+$/, "") + CLOSE);
    let next = cut;
    while (next < list.length && !list[next]!.escape && /^\s$/.test(list[next]!.text)) next++;
    prefix = indent + activeState(list, next);
    start = next;
  }
  return rows;
}
