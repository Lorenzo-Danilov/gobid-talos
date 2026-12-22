import type { ScrollbackLine } from "./native-scrollback.js";
import { plainText } from "./terminal-text.js";
import { tr } from "./i18n.js";

export const PROMPT_FOLDED_ROWS = 2;
export const PROMPT_TOGGLE_HREF = "talos-prompt-toggle:";
export const PROMPT_ATTACHMENT_ROW = /^ {3}└ /;
const REFERENCE_ROW = /^ {3}└ |^\s*[⤷↳] /;
const ATTACHED_ROW = /^ {3,}\S/;
export function promptAttachmentRows(entries: readonly ScrollbackLine[]): number {
  if (!entries.length || !REFERENCE_ROW.test(plainText(entries[0]!.text))) return 0;
  let count = 1;
  while (count < entries.length && (REFERENCE_ROW.test(plainText(entries[count]!.text)) || ATTACHED_ROW.test(plainText(entries[count]!.text)))) count++;
  return count;
}
const toggleRow = (id: number, label: string): ScrollbackLine =>
  ({ id: -300000 - id, text: "   \x1b]8;;" + PROMPT_TOGGLE_HREF + id + "\x1b\\ " + label + " \x1b]8;;\x1b\\" });

const isPromptStart = (text: string): boolean => text.includes("›") && text.includes("\x1b[48;") && /^ (?:▌ )?› /.test(plainText(text));

export class PromptViewport {
  private previous?: readonly ScrollbackLine[];
  private range?: { start: number; end: number };

  private locate(entries: readonly ScrollbackLine[]): void {
    if (entries === this.previous) return;
    this.previous = entries; this.range = undefined;
    for (let index = entries.length - 1; index >= 0; index--) {
      const text = entries[index]!.text;
      if (!isPromptStart(text)) continue;
      let start = index, end = index + 1;
      while (start > 0 && /^ ▌ /.test(plainText(entries[start - 1]!.text))) start--;
      while (end < entries.length && entries[end]!.text.includes("\x1b[48;")
        && /^(?:   | ▌ )/.test(plainText(entries[end]!.text)) && !PROMPT_ATTACHMENT_ROW.test(plainText(entries[end]!.text))) end++;
      this.range = { start, end }; break;
    }
  }

  neighbour(direction: -1 | 1, offset: number, maxOffset: number): { readonly entry: ScrollbackLine; readonly offset: number } | undefined {
    const top = maxOffset - offset;
    const starts = (this.previous ?? []).flatMap((entry, index) => isPromptStart(entry.text) ? [index] : []);
    const target = direction < 0 ? starts.findLast(index => index < top) : starts.find(index => index > top);
    return target === undefined ? undefined : { entry: this.previous![target]!, offset: Math.max(0, maxOffset - target) };
  }

  view(entries: readonly ScrollbackLine[], height: number, requestedOffset: number, anchor?: ScrollbackLine, expanded = false) {
    this.locate(entries);
    const rows = Math.max(1, height);
    const origin = Math.max(0, entries.length - rows, this.range?.start ?? 0);
    let offset = Math.min(origin, Math.max(0, requestedOffset));
    if (offset && anchor) {
      let index = entries.findIndex(entry => entry.id === anchor.id && entry.text === anchor.text);
      if (index < 0) index = entries.findIndex(entry => entry.id === anchor.id);
      if (index >= 0) offset = Math.max(0, origin - index);
    }
    if (offset || !this.range) return { entries: entries.slice(origin - offset, origin - offset + rows), offset, maxOffset: origin,
      pinnedRows: 0, promptId: undefined, promptOffset: 0 };
    const { start, end } = this.range;
    const prompt = entries.slice(start, end);
    const tail = entries.slice(end);
    const foldable = prompt.length > PROMPT_FOLDED_ROWS + 1 && rows > PROMPT_FOLDED_ROWS + 2;
    const cap = foldable && !expanded ? PROMPT_FOLDED_ROWS
      : prompt.length + tail.length <= rows ? prompt.length : Math.max(1, Math.floor(rows / 3));
    const pinned = prompt.slice(0, cap);
    const firstText = prompt.find(entry => /^ (?:▌ )?› /.test(plainText(entry.text)));
    if (firstText && !pinned.includes(firstText)) pinned[pinned.length - 1] = firstText;
    const toggle = !foldable ? [] : [toggleRow(entries[start]!.id, expanded
      ? tr("− Comprimi richiesta", "− Collapse request")
      : tr("+ {count} righe · espandi richiesta", "+ {count} lines · expand request", { count: prompt.length - pinned.length }))];
    const available = rows - pinned.length - toggle.length;
    const visible: (ScrollbackLine | undefined)[] = [...pinned, ...toggle];
    if (available > 0) {
      const attached = tail.slice(0, Math.min(promptAttachmentRows(tail), available));
      let first = attached.length;
      while (first < tail.length && !plainText(tail[first]!.text).trim()) first++;
      const answer = tail.slice(first);
      const remaining = available - attached.length;
      visible.push(...attached);
      if (remaining > 0) visible.push(undefined);
      if (remaining > 1) visible.push(...answer.slice(-Math.min(answer.length, remaining - 1)));
    }
    return { entries: visible, offset, maxOffset: origin, pinnedRows: pinned.length,
      promptId: entries[start]!.id, promptOffset: origin - start };
  }
}
