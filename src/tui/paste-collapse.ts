import { TEXT_REF } from "./attachment-refs.js";
import { tr } from "./i18n.js";
import { markPasted } from "../core/pasted-text.js";

export interface PastedBlock {
  readonly index: number;
  readonly ref: string;
  readonly text: string;
  readonly lines: number;
  readonly chars: number;
  readonly preview: string;
}

export interface CollapseThreshold {
  readonly minLines: number;
  readonly minChars: number;
}

export const DEFAULT_COLLAPSE: CollapseThreshold = { minLines: 6, minChars: 800 };

const MIN_SHORT_PASTE = 24, MAX_SHORT_PASTES = 50;

const REF_RE = new RegExp(TEXT_REF, "gi");

export function countLines(text: string): number {
  if (!text) return 0;
  return text.split("\n").length;
}

export function shouldCollapsePaste(text: string, threshold: CollapseThreshold = DEFAULT_COLLAPSE): boolean {
  if (!text) return false;
  return countLines(text) >= threshold.minLines || text.length >= threshold.minChars;
}

export function firstMeaningfulLine(text: string, max = 60): string {
  const line = text.split("\n").map((l) => l.trim()).find(Boolean) ?? "";
  const clean = line.replace(/\s+/g, " ");
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

export class PasteRegistry {
  private readonly blocks: PastedBlock[] = [];
  private shortPastes: readonly string[] = [];

  add(text: string): PastedBlock {
    const index = this.blocks.length + 1;
    let chars = 0;
    for (const _char of text) chars++;
    const block: PastedBlock = {
      index,
      ref: tr("[Text #{index} · {count} caratteri]", "[Text #{index} · {count} characters]", { index, count: chars }),
      text,
      lines: countLines(text),
      chars,
      preview: firstMeaningfulLine(text),
    };
    this.blocks.push(block);
    return block;
  }

  get(index: number): PastedBlock | undefined {
    return this.blocks.find((block) => block.index === index);
  }

  get size(): number {
    return this.blocks.length;
  }

  refsIn(text: string): readonly PastedBlock[] {
    const out: PastedBlock[] = [];
    for (const index of findPasteRefs(text)) {
      const block = this.get(index);
      if (block && !out.includes(block)) out.push(block);
    }
    return out;
  }

  expand(text: string): string {
    if (!this.blocks.length) return text;
    return text.replace(REF_RE, (match, digits: string) => {
      const block = this.get(Number(digits));
      return block ? block.text : match;
    });
  }

  noteShort(text: string): void {
    const inserted = text.replace(/[\r\n]+/g, " ").trim();
    if (inserted.length >= MIN_SHORT_PASTE) this.shortPastes = [...this.shortPastes.filter(item => item !== inserted), inserted].slice(-MAX_SHORT_PASTES);
  }

  expandMarked(text: string): string {
    const short = [...this.shortPastes].sort((left, right) => right.length - left.length);
    const spans: { readonly start: number; readonly end: number; readonly text: string }[] = [];
    const add = (start: number, end: number, content: string): void => { if (!spans.some(span => start < span.end && end > span.start)) spans.push({ start, end, text: content }); };
    for (const match of text.matchAll(REF_RE)) { const block = this.get(Number(match[1])); if (block) add(match.index, match.index + match[0].length, block.text); }
    for (const item of short) { const at = text.indexOf(item); if (at >= 0) add(at, at + item.length, item); }
    let out = "", from = 0;
    for (const span of spans.sort((left, right) => left.start - right.start)) { out += text.slice(from, span.start) + markPasted(span.text); from = span.end; }
    return out + text.slice(from);
  }

  reset(): void {
    this.shortPastes = [];
    this.blocks.length = 0;
  }
}

export function findPasteRefs(text: string): readonly number[] {
  const out: number[] = [];
  let match: RegExpExecArray | null;
  REF_RE.lastIndex = 0;
  while ((match = REF_RE.exec(text)) !== null) {
    const index = Number(match[1]);
    if (Number.isFinite(index) && !out.includes(index)) out.push(index);
  }
  return out;
}

export function pasteTokenSpanAt(buffer: string, cursor: number): { start: number; end: number } | null {
  REF_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = REF_RE.exec(buffer)) !== null) {
    const start = match.index;
    const end = start + match[0].length;
    if (cursor > start && cursor <= end) return { start, end };
  }
  return null;
}

export function describePastedBlock(block: PastedBlock): string {
  const size = block.lines === 1 ? "1 riga" : `${block.lines} righe`;
  return block.preview ? `${block.ref} · ${size} · ${block.preview}` : `${block.ref} · ${size}`;
}
