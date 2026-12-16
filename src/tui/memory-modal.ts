import type { ScreenKey, TerminalScreen } from "./terminal-screen.js";
import { listMemories, readMemory, type MemoryEntry } from "../core/project-memory.js";
import { tr } from "./i18n.js";
import { fitLine, oneLine, overlayRow, plainText, terminalWidth, wrapText, printableText } from "./terminal-text.js";
import { dimBackdropRows } from "./modal-backdrop.js";
import { DEFAULT_MEMORY_PALETTE, type MemoryPalette } from "./memory-palette.js";

export interface MemoryView {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly type: string;
  readonly body: string;
  readonly source?: string;
  readonly supersedes?: readonly string[];
  readonly updated?: string;
}

export interface MemoryLibrary {
  list(): readonly MemoryView[];
  read(name: string): MemoryView | undefined;
}

export interface MemoryModalOptions {
  readonly start: MemoryView;
  readonly library?: MemoryLibrary;
  readonly render: (body: string, width: number) => readonly string[];
  readonly backdrop?: readonly string[];
  readonly close?: () => void;
  readonly palette?: () => MemoryPalette;
}

const LINK_PATTERN = /\[\[([^\[\]\n]{1,80})\]\]/g;
const RESET = "\x1b[0m";

export function memoryLinks(body: string): string[] {
  return [...new Set([...body.matchAll(LINK_PATTERN)].map(match => match[1]!.trim()).filter(Boolean))];
}

export function memoryTypeLabel(type: string): string {
  const labels: Record<string, string> = { user: tr("utente", "user"), feedback: tr("feedback", "feedback"), project: tr("progetto", "project"), reference: tr("riferimento", "reference") };
  return labels[type] ?? type;
}

export function memoryViewOfInput(input: Readonly<Record<string, unknown>>): MemoryView {
  const name = oneLine(printableText(input["name"]));
  const supersedes = (Array.isArray(input["supersedes"]) ? input["supersedes"] : [input["supersedes"]]).map(printableText).map(value => value.trim()).filter(Boolean);
  const source = oneLine(printableText(input["source"]).trim());
  return { name, title: oneLine(printableText(input["title"])) || name, description: oneLine(printableText(input["description"]).trim()), type: printableText(input["type"]).trim(),
    body: printableText(input["body"]).trim(), ...(source ? { source } : {}), ...(supersedes.length ? { supersedes } : {}) };
}

export function memoryViewOfEntry(entry: MemoryEntry): MemoryView {
  return { name: entry.name, title: entry.name, description: entry.description, type: entry.type, body: entry.body.trim(),
    ...(entry.source ? { source: entry.source } : {}), ...(entry.supersedes?.length ? { supersedes: entry.supersedes } : {}), ...(entry.updated ? { updated: entry.updated } : {}) };
}

export function projectMemoryLibrary(dir: string | undefined): MemoryLibrary | undefined {
  if (!dir) return undefined;
  return {
    list: () => listMemories(dir).map(memoryViewOfEntry),
    read: name => { try { const entry = readMemory(dir, name); return entry && memoryViewOfEntry(entry); } catch { return undefined; } },
  };
}

type Action = { readonly kind: "open"; readonly name: string } | { readonly kind: "back" | "prev" | "next" | "close" };
interface Span { readonly start: number; readonly end: number; readonly action: Action; readonly key: string }
interface Region extends Span { readonly row: number }
interface Line { readonly content: string; readonly bg: string; readonly fg: string; readonly spans: readonly Span[] }
interface Chip { readonly label: string; readonly key: string; readonly action?: Action; readonly face?: string }

export class MemoryModalScreen implements TerminalScreen {
  readonly capturesPointer = true;
  private current: MemoryView;
  private readonly history: MemoryView[] = [];
  private offset = 0;
  private page = 1;
  private total = 0;
  private focus = -1;
  private hover: string | undefined;
  private notice = "";
  private regions: Region[] = [];
  private box = { left: 0, top: 0, width: 0, height: 0 };
  private all: readonly MemoryView[] | undefined;
  private bodyCache: { key: string; rows: readonly string[] } | undefined;
  private readonly backdrop: readonly string[];

  constructor(private readonly options: MemoryModalOptions) {
    const fresh = options.library?.read(options.start.name);
    this.current = fresh ? { ...fresh, title: options.start.title || fresh.title } : options.start;
    this.backdrop = options.backdrop ?? [];
  }

  get memory(): MemoryView { return this.current; }

  private get p(): MemoryPalette { return this.options.palette?.() ?? DEFAULT_MEMORY_PALETTE; }

  private memories(): readonly MemoryView[] {
    this.all ??= this.options.library?.list() ?? [];
    return this.all;
  }

  private targets(): string[] {
    return [...new Set([...memoryLinks(this.current.body), ...(this.current.supersedes ?? [])])];
  }

  private go(view: MemoryView, remember: boolean): void {
    if (remember) this.history.push(this.current);
    this.current = view;
    this.offset = 0;
    this.focus = -1;
    this.notice = "";
  }

  private run(action: Action): "close" | void {
    if (action.kind === "close") return "close";
    if (action.kind === "back") { const previous = this.history.pop(); if (previous) this.go(previous, false); return; }
    if (action.kind === "open") {
      const view = this.options.library?.read(action.name);
      if (view) this.go(view, true);
      else this.notice = tr("Memoria non trovata: {name}", "Memory not found: {name}", { name: action.name });
      return;
    }
    const list = this.memories();
    if (!list.length) return;
    const index = list.findIndex(view => view.name === this.current.name);
    const step = action.kind === "next" ? 1 : -1;
    const target = index < 0 ? (step > 0 ? 0 : list.length - 1) : (index + step + list.length) % list.length;
    if (target !== index) this.go(list[target]!, false);
  }

  key(text: string, key: ScreenKey): "close" | void {
    const name = key.name ?? text;
    if (name === "escape" || name === "q" || key.ctrl && name === "c") return "close";
    if (name === "tab") {
      const count = this.targets().length;
      if (count) this.focus = this.focus < 0 ? (key.shift ? count - 1 : 0) : (this.focus + (key.shift ? -1 : 1) + count) % count;
      return;
    }
    if (name === "return") {
      const target = this.targets()[this.focus];
      return target ? this.run({ kind: "open", name: target }) : "close";
    }
    if (name === "left" || text === "[") return this.run({ kind: "prev" });
    if (name === "right" || text === "]") return this.run({ kind: "next" });
    if (name === "backspace") return this.run({ kind: "back" });
    const steps: Record<string, number> = { up: -1, down: 1, pageup: -this.page, pagedown: this.page, space: this.page, home: -Infinity, end: Infinity };
    const step = steps[name];
    if (step !== undefined) this.scroll(step);
  }

  scroll(delta: number): void {
    const limit = Math.max(0, this.total - this.page);
    this.offset = Math.max(0, Math.min(limit, Number.isFinite(delta) ? this.offset + delta : delta > 0 ? limit : 0));
  }

  pointer(x: number, y: number, press: boolean): boolean {
    const column = x - 1, row = y - 1;
    const region = this.regions.find(item => item.row === row && column >= item.start && column <= item.end);
    const changed = region?.key !== this.hover;
    this.hover = region?.key;
    if (!press) return changed;
    const inside = column >= this.box.left && column < this.box.left + this.box.width && row >= this.box.top && row < this.box.top + this.box.height;
    if (!region && !inside) { this.options.close?.(); return true; }
    if (region && this.run(region.action) === "close") this.options.close?.();
    return true;
  }

  private body(width: number): readonly string[] {
    const key = this.current.name + "\0" + width + "\0" + this.current.body.length;
    if (this.bodyCache?.key !== key) {
      const rows = this.current.body ? this.options.render(this.current.body, width) : [this.p.muted + tr("(memoria vuota)", "(empty memory)") + RESET];
      this.bodyCache = { key, rows: rows.flatMap(row => row.split("\n")) };
    }
    return this.bodyCache.rows;
  }

  private chipRows(chips: readonly Chip[], width: number, lead: string): Line[] {
    const lines: Line[] = [];
    let content = this.p.muted + lead + RESET, used = terminalWidth(lead), spans: Span[] = [];
    for (const chip of chips) {
      const label = " " + fitLine(chip.label, Math.max(4, width - 4)) + " ";
      const size = terminalWidth(label);
      if (used + size > width && spans.length + (used > terminalWidth(lead) ? 1 : 0)) {
        lines.push({ content, bg: this.p.panel, fg: this.p.text, spans });
        content = " ".repeat(terminalWidth(lead)); used = terminalWidth(lead); spans = [];
      }
      const active = chip.action && (this.hover === chip.key || this.targets()[this.focus] !== undefined && chip.key === "chip:" + this.targets()[this.focus]);
      content += (active ? this.p.chipOn : chip.face ?? (chip.action ? this.p.chip : this.p.chipOff)) + label + RESET + " ";
      if (chip.action) spans.push({ start: used, end: used + size - 1, action: chip.action, key: chip.key });
      used += size + 1;
    }
    lines.push({ content, bg: this.p.panel, fg: this.p.text, spans });
    return lines;
  }

  private bodyLine(row: string, focused: string | undefined): { content: string; spans: Span[] } {
    const plain = plainText(row);
    const spans: Span[] = [];
    let content = row;
    for (const match of plain.matchAll(LINK_PATTERN)) {
      const name = match[1]!.trim();
      const start = terminalWidth(plain.slice(0, match.index));
      const key = "body:" + name + ":" + start;
      spans.push({ start, end: start + terminalWidth(match[0]) - 1, action: { kind: "open", name }, key });
      const on = this.hover === key || focused === name;
      content = content.replace(match[0], (on ? this.p.linkOn : this.p.link) + match[0] + "\x1b[24;49m" + this.p.panel + this.p.text);
    }
    return { content, spans };
  }

  render(width: number, height: number): readonly string[] {
    const backdrop = dimBackdropRows(this.backdrop, this.p.backdrop);
    const rows = Array.from({ length: height }, (_, index) => fitLine(backdrop[index] ?? "", Math.max(1, width - 1)) + RESET);
    const boxWidth = Math.min(width, Math.max(24, Math.min(110, width - 4)));
    const inner = Math.max(10, boxWidth - 6);
    const list = this.memories();
    const position = list.findIndex(view => view.name === this.current.name);
    const view = this.current;
    const lines: Line[] = [];
    const add = (content = "", bg = this.p.panel, fg = this.p.text, spans: readonly Span[] = []): void => { lines.push({ content, bg, fg, spans }); };
    const split = (left: string, right: string): string => {
      const fittedRight = fitLine(right, Math.floor(inner / 2));
      const fittedLeft = fitLine(left, Math.max(1, inner - terminalWidth(plainText(fittedRight)) - 2));
      return fittedLeft + " ".repeat(Math.max(1, inner - terminalWidth(fittedLeft) - terminalWidth(fittedRight))) + fittedRight;
    };

    add("", this.p.header);
    const trail = [...this.history.slice(-2).map(item => item.name), view.name];
    add(split(tr("Memorie", "Memories") + " › " + (this.history.length > 2 ? "… › " : "") + trail.join(" › "),
      position >= 0 ? `${position + 1}/${list.length}` : ""), this.p.header, this.p.muted);
    add("\x1b[1m" + fitLine(view.title || view.name, inner) + "\x1b[22m", this.p.header);
    for (const row of wrapText(view.description, inner, true).slice(0, 2)) add(row, this.p.header, this.p.muted);
    const meta = [view.updated ? tr("aggiornata {date}", "updated {date}", { date: view.updated }) : "",
      view.source ? tr("fonte: {source}", "source: {source}", { source: view.source }) : ""].filter(Boolean).join(" · ");
    if (view.type || meta) {
      const chip = view.type ? (this.p.types[view.type] ?? this.p.chipOff) + " #" + memoryTypeLabel(view.type) + " " + RESET + " " : "";
      add(chip + this.p.muted + fitLine(meta, Math.max(1, inner - terminalWidth(plainText(chip)))), this.p.header);
    }
    add("", this.p.header);

    const links = memoryLinks(view.body), replaced = view.supersedes ?? [];
    if (links.length || replaced.length) {
      add();
      const chips: Chip[] = [...links.map(name => ({ label: "↗ " + name, key: "chip:" + name, action: { kind: "open", name } as const })),
        ...replaced.map(name => ({ label: "↺ " + name, key: "chip:" + name, action: { kind: "open", name } as const }))];
      for (const line of this.chipRows(chips, inner, tr("Collegamenti", "Links") + " ")) lines.push(line);
    }
    add();

    const footerRows = 3 + (this.notice ? 1 : 0);
    const bodyWidth = Math.max(4, inner - 2);
    const body = this.body(bodyWidth);
    const room = Math.max(3, height - 2 - lines.length - footerRows - 1);
    const visible = Math.min(body.length, room);
    this.total = body.length;
    this.page = Math.max(1, visible);
    this.scroll(0);
    const thumb = body.length > visible ? Math.max(1, Math.round(visible * visible / body.length)) : 0;
    const thumbAt = thumb ? Math.round(this.offset / Math.max(1, body.length - visible) * (visible - thumb)) : 0;
    const focused = this.targets()[this.focus];
    body.slice(this.offset, this.offset + visible).forEach((row, index) => {
      const fitted = fitLine(row, bodyWidth);
      const line = this.bodyLine(fitted, focused);
      const bar = !thumb ? " " : index >= thumbAt && index < thumbAt + thumb ? this.p.text + "┃" : this.p.muted + "│";
      add(line.content + "\x1b[24;22m" + this.p.text + " ".repeat(Math.max(0, bodyWidth - terminalWidth(fitted)) + 1) + bar, this.p.panel, this.p.text, line.spans);
    });

    add(this.p.muted + "─".repeat(inner));
    const buttons: Chip[] = [
      { label: tr("‹ Precedente", "‹ Previous"), key: "nav:prev", ...(list.length > 1 ? { action: { kind: "prev" } as const } : {}) },
      { label: tr("← Indietro", "← Back"), key: "nav:back", ...(this.history.length ? { action: { kind: "back" } as const } : {}) },
      { label: tr("Successiva ›", "Next ›"), key: "nav:next", ...(list.length > 1 ? { action: { kind: "next" } as const } : {}) },
    ];
    const navigation = this.chipRows(buttons, inner, "")[0]!;
    const closeLabel = " " + tr("Esc Chiudi", "Esc Close") + " ";
    const closeStart = inner - terminalWidth(closeLabel);
    const navigationWidth = terminalWidth(plainText(navigation.content));
    if (closeStart > navigationWidth) {
      const on = this.hover === "nav:close";
      lines.push({ ...navigation, content: navigation.content + " ".repeat(closeStart - navigationWidth) + (on ? this.p.chipOn : this.p.button) + closeLabel + RESET,
        spans: [...navigation.spans, { start: closeStart, end: inner - 1, action: { kind: "close" }, key: "nav:close" }] });
    } else lines.push(navigation);
    const range = body.length > visible ? `${this.offset + 1}-${this.offset + visible}/${body.length}` : "";
    add(split(tr("Tab collegamenti · Invio apri · ←→ memorie · Backspace indietro · ↑↓ scorri", "Tab links · Enter open · ←→ memories · Backspace back · ↑↓ scroll"), range), this.p.panel, this.p.muted);
    if (this.notice) add(fitLine(this.notice, inner), this.p.panel, this.p.error);
    add();

    const shown = lines.slice(0, height);
    const left = Math.max(0, Math.floor((width - boxWidth) / 2));
    const top = Math.max(0, Math.floor((height - shown.length) / 2));
    this.box = { left, top, width: boxWidth, height: shown.length };
    this.regions = [];
    shown.forEach((line, index) => {
      const fitted = fitLine(line.content, inner);
      const filled = fitted.replace(/\x1b\[0?m/g, RESET + line.bg + line.fg);
      rows[top + index] = overlayRow(backdrop[top + index] ?? "", left, line.bg + line.fg + "   " + filled + line.bg + " ".repeat(Math.max(0, inner - terminalWidth(fitted)) + boxWidth - inner - 3) + RESET, boxWidth, width, this.p.backdrop);
      for (const span of line.spans) this.regions.push({ ...span, row: top + index, start: left + 3 + span.start, end: left + 3 + span.end });
    });
    return rows;
  }
}