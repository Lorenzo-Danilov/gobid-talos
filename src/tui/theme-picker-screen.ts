import type { ThemeSpec } from "./theme.js";
import type { ScreenKey, TerminalScreen } from "./terminal-screen.js";
import { mixRgb, type Rgb } from "./rgb.js";
import { tr } from "./i18n.js";
import { terminalWidth } from "./terminal-text.js";
import { themeColors } from "./theme-landscape.js";
import { themePreviewRows, themeTone } from "./theme-preview.js";
import { paintSpans, spread, type Span } from "./panel-kit.js";

export interface ThemePickerEntry {
  readonly key: string;
  readonly label: string;
  readonly detail: string;
  readonly spec: ThemeSpec;
  readonly auto?: boolean;
}

export interface ThemePickerOptions {
  readonly entries: readonly ThemePickerEntry[];
  readonly current: string;
  readonly done: (key: string | null) => void;
  readonly close?: () => void;
}

type Row = { readonly kind: "group"; readonly label: string } | { readonly kind: "entry"; readonly index: number } | { readonly kind: "gap" };
interface Region { readonly key: string; readonly row: number; readonly start: number; readonly end: number }

const LIST_MIN = 30;
const LIST_MAX = 36;
const PREVIEW_MIN = 40;
const SWATCH_TOKENS = ["background", "rowBg", "accent", "text"] as const;

export function themeGroupLabel(entry: ThemePickerEntry): string {
  if (entry.auto) return tr("Automatico", "Automatic");
  return entry.spec.mode === "light" ? tr("Chiari", "Light") : tr("Scuri", "Dark");
}

export function themeGroupRank(entry: ThemePickerEntry): number {
  return entry.auto ? 0 : entry.spec.mode === "light" ? 2 : 1;
}

export function themeMatches(entry: ThemePickerEntry, filter: string): boolean {
  const query = filter.trim().toLowerCase();
  return !query || [entry.label, entry.key, entry.detail].some(value => value.toLowerCase().includes(query));
}

export class ThemePickerScreen implements TerminalScreen {
  readonly capturesPointer = true;
  private filter = "";
  private focus: number;
  private offset = 0;
  private hover: string | undefined;
  private regions: Region[] = [];
  private result: string | null = null;
  private settled = false;

  constructor(private readonly options: ThemePickerOptions) {
    this.focus = Math.max(0, options.entries.findIndex(entry => entry.key === options.current));
  }

  get highlighted(): ThemePickerEntry | undefined { return this.options.entries[this.focus]; }

  private visible(): readonly number[] {
    const entries = this.options.entries;
    return entries.flatMap((entry, index) => themeMatches(entry, this.filter) ? [index] : [])
      .sort((a, b) => themeGroupRank(entries[a]!) - themeGroupRank(entries[b]!) || a - b);
  }

  private rows(): readonly Row[] {
    const rows: Row[] = [];
    let group = "";
    for (const index of this.visible()) {
      const label = themeGroupLabel(this.options.entries[index]!);
      if (label !== group) {
        if (group) rows.push({ kind: "gap" });
        rows.push({ kind: "group", label });
        group = label;
      }
      rows.push({ kind: "entry", index });
    }
    return rows;
  }

  private move(delta: number): void {
    const visible = this.visible();
    if (!visible.length) return;
    const at = visible.indexOf(this.focus);
    const next = at < 0 ? 0 : Math.max(0, Math.min(visible.length - 1, at + delta));
    this.focus = visible[next]!;
  }

  private cycle(delta: number): void {
    const visible = this.visible();
    if (!visible.length) return;
    const at = visible.indexOf(this.focus);
    this.focus = visible[((at < 0 ? 0 : at + delta) % visible.length + visible.length) % visible.length]!;
  }

  private refocus(): void {
    const visible = this.visible();
    if (visible.length && !visible.includes(this.focus)) this.focus = visible[0]!;
  }

  private finish(key: string | null): "close" {
    this.result = key;
    return "close";
  }

  private choose(): "close" | void {
    if (!this.visible().includes(this.focus)) return;
    return this.finish(this.highlighted?.key ?? null);
  }

  dispose(): void {
    if (this.settled) return;
    this.settled = true;
    this.options.done(this.result);
  }

  key(text: string, key: ScreenKey): "close" | void {
    const name = key.name ?? text;
    if (key.ctrl && name === "c") return this.finish(null);
    if (name === "escape") {
      if (!this.filter) return this.finish(null);
      this.filter = "";
      return;
    }
    if (name === "return" || name === "enter") return this.choose();
    if (name === "down" || name === "tab" && !key.shift) return void this.cycle(1);
    if (name === "up" || name === "tab" && key.shift) return void this.cycle(-1);
    if (name === "pagedown") return void this.move(5);
    if (name === "pageup") return void this.move(-5);
    if (name === "home") return void this.move(-Infinity);
    if (name === "end") return void this.move(Infinity);
    if (name === "backspace") { this.filter = this.filter.slice(0, -1); this.refocus(); return; }
    if (text && !key.ctrl && !key.meta && /^[^\x00-\x1f\x7f]+$/u.test(text)) { this.filter += text; this.refocus(); }
  }

  paste(text: string): void {
    this.filter += text.replace(/[\x00-\x1f\x7f]/g, "");
    this.refocus();
  }

  scroll(delta: number): void { this.move(Math.sign(delta)); }

  pointer(x: number, y: number, press: boolean): boolean {
    const column = x - 1, row = y - 1;
    const region = this.regions.find(item => item.row === row && column >= item.start && column <= item.end);
    const changed = region?.key !== this.hover;
    this.hover = region?.key;
    if (!press || !region) return changed;
    if (region.key === "apply") { if (this.choose() === "close") this.options.close?.(); return true; }
    if (region.key === "cancel") { this.finish(null); this.options.close?.(); return true; }
    if (region.key.startsWith("entry:")) {
      const index = Number(region.key.slice("entry:".length));
      if (index === this.focus) { this.finish(this.highlighted?.key ?? null); this.options.close?.(); }
      else this.focus = index;
    }
    return true;
  }

  render(width: number, height: number): readonly string[] {
    const W = Math.max(20, width - 1), H = Math.max(8, height);
    const entry = this.highlighted ?? this.options.entries[0];
    const spec = entry?.spec;
    if (!spec || !entry) return Array.from({ length: H }, () => "");
    const tone = themeTone(spec), colors = themeColors(spec), { background, text, accent } = colors;
    const muted = tone("muted"), panel = colors.panel, focusBg = mixRgb(background, colors.tint, colors.light ? 0.16 : 0.2);
    const line = (spans: readonly Span[], fill: Rgb = background, size = W): string => paintSpans(spans, size, fill, text);
    this.regions = [];
    const current = this.options.entries.find(item => item.key === this.options.current);
    const header = line(spread([{ text: "  ◆ ", fg: accent }, { text: tr("Temi", "Themes"), bold: true },
      { text: "   " + tr("L'anteprima cambia mentre scorri", "The preview changes as you move"), fg: muted }],
      [{ text: tr("In uso", "In use") + "  ", fg: muted }, { text: (current?.label ?? this.options.current) + "  ", bold: true }], W));
    const listWidth = Math.max(LIST_MIN, Math.min(LIST_MAX, Math.floor(W * 0.3)));
    const previewLeft = 2 + listWidth + 3, previewWidth = W - previewLeft - 2;
    const showPreview = previewWidth >= PREVIEW_MIN && H >= 14;
    const listSize = showPreview ? listWidth : Math.max(LIST_MIN, W - 4);
    const bodyTop = 3, bodyHeight = Math.max(1, H - bodyTop - 2);
    const list = this.listRows(listSize, bodyHeight, bodyTop, { background, text, accent, muted, panel, focusBg });
    const preview = showPreview ? this.previewRows(entry, previewWidth, bodyHeight, muted, accent) : [];
    const pad = line([], background, 2), gap = line([], background, 3);
    const body = Array.from({ length: bodyHeight }, (_, index) => pad + (list[index] ?? line([], background, listSize))
      + (showPreview ? gap + (preview[index] ?? line([], background, previewWidth)) + line([], background, W - previewLeft - previewWidth) : line([], background, W - 2 - listSize)));
    const footer = this.footer(W, H - 2, { background, muted, panel, text, selectedBg: tone("selectedBg", accent), selectedText: tone("selectedText", background) });
    return [line([]), header, line([]), ...body, footer, line([])].slice(0, H);
  }

  private listRows(width: number, height: number, top: number,
    c: { background: Rgb; text: Rgb; accent: Rgb; muted: Rgb; panel: Rgb; focusBg: Rgb }): readonly string[] {
    const paint = (spans: readonly Span[], fill: Rgb = c.background): string => paintSpans(spans, width, fill, c.text);
    const search = paint(this.filter
      ? [{ text: " ⌕ ", fg: c.accent }, { text: this.filter, fg: c.text }, { text: "▏", fg: c.accent }]
      : [{ text: " ⌕ ", fg: c.muted }, { text: tr("Scrivi per cercare", "Type to search"), fg: c.muted }], c.panel);
    const rows = this.rows();
    const room = Math.max(1, height - 2);
    const focusRow = rows.findIndex(row => row.kind === "entry" && row.index === this.focus);
    if (focusRow >= 0) {
      if (focusRow < this.offset) this.offset = Math.max(0, focusRow - 1);
      if (focusRow >= this.offset + room) this.offset = focusRow - room + 1;
    }
    this.offset = Math.max(0, Math.min(this.offset, Math.max(0, rows.length - room)));
    const out = [search, paint([])];
    if (!rows.length) out.push(paint([{ text: " " + tr("Nessun tema trovato", "No theme found"), fg: c.muted }]));
    for (const [at, row] of rows.slice(this.offset, this.offset + room).entries()) {
      if (row.kind === "gap") { out.push(paint([])); continue; }
      if (row.kind === "group") { out.push(paint([{ text: " " + row.label.toUpperCase(), fg: c.muted, bold: true }])); continue; }
      const item = this.options.entries[row.index]!, focused = row.index === this.focus, hovered = this.hover === "entry:" + row.index;
      const own = themeTone(item.spec);
      const swatch: Span[] = SWATCH_TOKENS.map(token => ({ text: "  ", bg: own(token) }));
      const mark: Span = item.key === this.options.current ? { text: "✓ ", fg: c.accent } : { text: "  " };
      const spans = spread([{ text: focused ? "▌" : " ", fg: c.accent }, { text: " " + item.label, fg: focused ? c.text : hovered ? c.text : mixRgb(c.text, c.muted, 0.35), bold: focused }],
        [mark, ...swatch, { text: " " }], width);
      out.push(paint(spans, focused ? c.focusBg : hovered ? mixRgb(c.background, c.focusBg, 0.5) : c.background));
      this.regions.push({ key: "entry:" + row.index, row: top + 2 + at, start: 2, end: 2 + width - 1 });
    }
    if (this.offset + room < rows.length) {
      const last = top + out.length - 1;
      this.regions = this.regions.filter(region => region.row !== last);
      out[out.length - 1] = paint([{ text: "  ↓ " + tr("altri temi", "more themes"), fg: c.muted }]);
    }
    return out.slice(0, height);
  }

  private previewRows(entry: ThemePickerEntry, width: number, height: number, muted: Rgb, accent: Rgb): readonly string[] {
    const { background, text } = themeColors(entry.spec);
    const title = paintSpans([{ text: entry.label, fg: accent, bold: true }, { text: "  ·  " + entry.detail, fg: muted }], width, background, text);
    const window = themePreviewRows(entry.spec, entry.label + (entry.auto ? " · auto" : ""), width, Math.max(4, height - 2));
    return [title, paintSpans([], width, background, text), ...window];
  }

  private footer(width: number, row: number,
    c: { background: Rgb; muted: Rgb; panel: Rgb; text: Rgb; selectedBg: Rgb; selectedText: Rgb }): string {
    const hints: Span = { text: "  ↑↓ " + tr("scegli", "choose") + " · " + tr("Invio applica", "Enter apply") + " · "
      + tr("Esc annulla", "Esc cancel") + " · " + tr("scrivi per cercare", "type to search"), fg: c.muted };
    const apply = " " + tr("Applica", "Apply") + " ", cancel = " " + tr("Annulla", "Cancel") + " ";
    const buttons: Span[] = [
      { text: apply, bg: c.selectedBg, fg: c.selectedText, bold: this.hover === "apply" }, { text: "  " },
      { text: cancel, bg: this.hover === "cancel" ? mixRgb(c.panel, c.text, 0.18) : c.panel, fg: c.text }, { text: "  " },
    ];
    const cancelEnd = width - 2, cancelStart = cancelEnd - terminalWidth(cancel);
    const applyEnd = cancelStart - 2, applyStart = applyEnd - terminalWidth(apply);
    this.regions.push({ key: "apply", row, start: applyStart, end: applyEnd - 1 }, { key: "cancel", row, start: cancelStart, end: cancelEnd - 1 });
    return paintSpans(spread([hints], buttons, width), width, c.background, c.text);
  }
}
