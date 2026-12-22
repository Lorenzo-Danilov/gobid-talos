import type { ThemeSpec } from "./theme.js";
import type { ScreenKey, TerminalScreen } from "./terminal-screen.js";
import type { Rgb } from "./rgb.js";
import { tr } from "./i18n.js";
import { filledRow, hintRow, paintSpans, panelPalette, spanWidth, spread, type PanelPalette, type Span } from "./panel-kit.js";
import { pixelScene, renderPixelScene } from "./setup-pixels.js";
import { fitLine, terminalWidth, wrapText } from "./terminal-text.js";
import { themePreviewRows } from "./theme-preview.js";

export type SetupTone = "muted" | "accent" | "success" | "warning";

export interface SetupLine {
  readonly text: string;
  readonly tone?: SetupTone;
  readonly required?: boolean;
}

export interface SetupOption {
  readonly key: string;
  readonly label: string;
  readonly detail?: string;
  readonly badge?: { readonly text: string; readonly tone: SetupTone };
  readonly spec?: ThemeSpec;
  readonly value?: string;
}

export interface SetupView {
  readonly spec: ThemeSpec;
  readonly steps?: { readonly labels: readonly string[]; readonly index: number };
  readonly hero?: readonly string[];
  readonly title: string;
  readonly text: readonly SetupLine[];
  readonly options: readonly SetupOption[];
  readonly notice?: SetupLine;
  readonly aside?: "chat" | "scene";
  readonly canGoBack: boolean;
  readonly escapeLabel: string;
}

export type SetupChoice = { readonly kind: "choose"; readonly key: string } | { readonly kind: "back" } | { readonly kind: "close" };

export interface SetupScreenOptions {
  readonly view: () => SetupView;
  readonly focus?: string;
  readonly typeAheadMs?: number;
  readonly now?: () => number;
  readonly onValue?: (key: string, delta: number) => void;
  readonly close?: () => void;
  readonly done: (choice: SetupChoice) => void;
}

const ASIDE_COLUMNS = 104;
const ASIDE_ROWS = 20;
const MAIN_MAX = 72;
const INLINE_DETAIL = 60;

function toneInk(tone: SetupTone | undefined, p: PanelPalette): Rgb {
  return tone === "muted" ? p.muted : tone === "accent" ? p.accent : tone === "success" ? p.success : tone === "warning" ? p.warning : p.text;
}

export class SetupScreen implements TerminalScreen {
  private focus: number;
  private settled = false;
  private choice: SetupChoice = { kind: "close" };
  private regions: readonly { readonly row: number; readonly index: number }[] = [];
  private clickable = 0;
  private readonly readyAt: number;

  constructor(private readonly options: SetupScreenOptions) {
    this.focus = Math.max(0, options.view().options.findIndex(option => option.key === options.focus));
    this.readyAt = this.now() + (options.typeAheadMs ?? 0);
  }

  get focused(): SetupOption | undefined { return this.options.view().options[this.focus]; }

  private now(): number { return (this.options.now ?? Date.now)(); }

  private finish(choice: SetupChoice): "close" {
    this.choice = choice;
    return "close";
  }

  private choose(index: number): "close" | void {
    const option = this.options.view().options[index];
    if (!option || this.now() < this.readyAt) return;
    this.focus = index;
    if (option.value !== undefined) { this.options.onValue?.(option.key, 1); return; }
    return this.finish({ kind: "choose", key: option.key });
  }

  private move(delta: number): void {
    const count = this.options.view().options.length;
    if (count) this.focus = ((this.focus + delta) % count + count) % count;
  }

  dispose(): void {
    if (this.settled) return;
    this.settled = true;
    this.options.done(this.choice);
  }

  key(text: string, key: ScreenKey): "close" | void {
    const name = key.name ?? text, view = this.options.view(), current = view.options[this.focus];
    if (key.ctrl) return name === "c" ? this.finish({ kind: "close" }) : undefined;
    if (name === "escape") return this.finish({ kind: view.canGoBack ? "back" : "close" });
    if (name === "return" || name === "enter") return this.choose(this.focus);
    if (name === "down" || name === "tab" && !key.shift) return this.move(1);
    if (name === "up" || name === "tab") return this.move(-1);
    if (name === "home") { this.focus = 0; return; }
    if (name === "end") { this.focus = Math.max(0, view.options.length - 1); return; }
    if (name === "left" || name === "right") {
      if (current?.value !== undefined) return this.options.onValue?.(current.key, name === "left" ? -1 : 1);
      return name === "left" && view.canGoBack ? this.finish({ kind: "back" }) : undefined;
    }
    if (/^[1-9]$/.test(text) && !key.meta) return this.choose(Number(text) - 1);
  }

  scroll(delta: number): void { this.move(Math.sign(delta)); }

  pointer(x: number, y: number, press: boolean): boolean {
    const region = x <= this.clickable ? this.regions.find(item => item.row === y - 1) : undefined;
    if (!region) return false;
    const changed = region.index !== this.focus;
    this.focus = region.index;
    if (press && this.choose(region.index) === "close") this.options.close?.();
    return changed || press;
  }

  render(width: number, height: number): readonly string[] {
    const view = this.options.view(), W = Math.max(24, width - 1), H = Math.max(8, height);
    this.focus = Math.max(0, Math.min(this.focus, view.options.length - 1));
    const spec = view.options[this.focus]?.spec ?? view.spec, p = panelPalette(spec);
    const margin = W >= 60 ? 3 : 1;
    const aside = view.aside && W >= ASIDE_COLUMNS && H >= ASIDE_ROWS ? Math.min(60, Math.floor(W * 0.44)) : 0;
    const main = Math.min(MAIN_MAX, W - margin * 2 - (aside ? aside + 3 : 0));
    const top = this.topRows(view, W, margin, p);
    const room = Math.max(1, H - top.length - 2);
    const { rows, regions } = this.mainRows(view, main, room, p);
    this.regions = regions.map(item => ({ row: item.row + top.length, index: item.index }));
    this.clickable = margin + main;
    const side = aside ? this.asideRows(view.aside!, spec, aside, room, p) : [];
    const blank = (size: number): string => paintSpans([], size, p.base, p.text);
    const gap = W - margin - main - aside - (aside ? margin : 0);
    const body = Array.from({ length: room }, (_, index) => blank(margin) + (rows[index] ?? blank(main)) + blank(gap)
      + (aside ? (side[index] ?? blank(aside)) + blank(margin) : ""));
    const hints = [tr("↑↓ scegli", "↑↓ choose"), tr("Invio conferma", "Enter confirm"),
      `Esc ${view.escapeLabel}`].join(" · ");
    return [...top, ...body, hintRow(p, W, hints), blank(W)].slice(0, H);
  }

  private topRows(view: SetupView, width: number, margin: number, p: PanelPalette): readonly string[] {
    const line = (spans: readonly Span[]): string => paintSpans(spans, width, p.base, p.text);
    const left: Span[] = [{ text: " ".repeat(margin) }, { text: "◆ ", fg: p.accent }, { text: "GOBIDGROUP TALOS", bold: true }];
    if (!view.steps) return [line([]), line(left), line([])];
    const { labels, index } = view.steps;
    const track = labels.flatMap((label, at): Span[] => [
      ...(at ? [{ text: at <= index ? " ━━ " : " ── ", fg: at <= index ? p.accent : p.line }] : []),
      { text: at < index ? "✓ " : at === index ? "● " : "○ ", fg: at < index ? p.success : at === index ? p.accent : p.faint },
      { text: label, fg: at === index ? p.text : p.muted, bold: at === index },
    ]);
    const short: Span[] = [{ text: `${index + 1}/${labels.length} `, fg: p.muted }, { text: labels[index] ?? "", bold: true }];
    const full = spanWidth(left) + spanWidth(track) + margin + 4 <= width;
    return [line([]), line(spread(left, [...(full ? track : short), { text: " ".repeat(margin) }], width)), line([])];
  }

  private mainRows(view: SetupView, width: number, room: number, p: PanelPalette): { rows: readonly string[]; regions: readonly { row: number; index: number }[] } {
    const paint = (spans: readonly Span[], fill: Rgb = p.base): string => paintSpans(spans, width, fill, p.text);
    const prose = (lines: readonly SetupLine[]): readonly string[] => lines.flatMap(item => (item.text ? wrapText(item.text, width, true) : [""])
      .map(row => paint([{ text: row, fg: toneInk(item.tone, p) }])));
    const count = view.options.length, blank = paint([]);
    const notice = view.notice ? [blank, ...prose([view.notice])] : [];
    const hero = view.hero && view.hero.every(row => terminalWidth(row) <= width) ? [...view.hero.map(row => paint([{ text: row, fg: p.accent }])), blank] : [];
    const title = [paint([{ text: view.title, bold: true }])];
    const all = [...prose(view.text), blank], needed = [...prose(view.text.filter(item => item.required)), blank];
    const plans = [
      { head: [...hero, ...title, ...all], size: 3 }, { head: [...title, ...all], size: 3 },
      { head: [...hero, ...title, ...all], size: 2 }, { head: [...title, ...all], size: 2 },
      { head: [...title, ...all], size: 1 }, { head: [...title, ...needed], size: 1 },
    ];
    const least = plans.at(-1)!, tight = needed.slice(0, -1);
    const plan = plans.find(item => item.head.length + count * item.size + notice.length <= room)
      ?? (least.head.length + notice.length < room ? least : { head: tight.slice(0, Math.max(0, room - notice.length - 1)), size: 1 });
    const visible = Math.max(1, Math.min(count, Math.floor((room - plan.head.length - notice.length) / plan.size)));
    const first = Math.max(0, Math.min(this.focus - Math.floor(visible / 2), count - visible));
    const column = Math.max(0, ...view.options.map(option => terminalWidth(option.label)));
    const optionSize = view.options.some(option => option.detail) ? plan.size : 1;
    const rows: string[] = [...plan.head], regions: { row: number; index: number }[] = [];
    for (let index = first; index < first + visible; index++) {
      for (const row of this.optionRows(view.options[index]!, index, width, optionSize, column, p)) {
        regions.push({ row: rows.length, index });
        rows.push(row);
      }
      if (plan.size === 3) rows.push(blank);
    }
    rows.push(...(plan.size === 3 ? notice.slice(1) : notice));
    return { rows: rows.slice(0, room), regions };
  }

  private optionRows(option: SetupOption, index: number, width: number, size: number, column: number, p: PanelPalette): readonly string[] {
    const active = index === this.focus, fill = active ? p.focus : p.base;
    const mark: Span[] = [{ text: active ? "› " : "  ", fg: p.accent, bold: true }, { text: index < 9 ? `${index + 1}  ` : "   ", fg: active ? p.accent : p.faint }];
    const badge: Span[] = option.value !== undefined
      ? [{ text: "‹ ", fg: active ? p.accent : p.faint }, { text: option.value, bold: true }, { text: " › ", fg: active ? p.accent : p.faint }]
      : option.badge ? [{ text: option.badge.text + " ", fg: toneInk(option.badge.tone, p) }] : [];
    const room = Math.max(4, width - spanWidth(mark) - spanWidth(badge) - 1);
    const label = fitLine(option.label, room, true), detail = option.detail ?? "";
    const inline = size === 1 && detail && width >= INLINE_DETAIL ? fitLine(" ".repeat(2 + Math.max(0, column - terminalWidth(label))) + detail, Math.max(0, room - terminalWidth(label)), true) : "";
    const head = paintSpans(spread([...mark, { text: label, fg: active ? p.text : undefined, bold: active }, { text: inline, fg: p.muted }], badge, width), width, fill, p.text);
    return size === 1 ? [head]
      : [head, paintSpans([{ text: "     " }, { text: fitLine(detail, Math.max(1, width - 6), true), fg: p.muted }], width, fill, p.text)];
  }

  private asideRows(kind: "chat" | "scene", spec: ThemeSpec, width: number, height: number, p: PanelPalette): readonly string[] {
    if (kind === "chat") return themePreviewRows(spec, tr("Anteprima", "Preview"), width, Math.min(height, 26));
    const art = renderPixelScene(pixelScene(spec.name), width, height);
    const left = Math.max(0, Math.floor((width - terminalWidth(art[0] ?? "")) / 2));
    return art.map(row => filledRow(" ".repeat(left) + row, width, p.base, p.text));
  }
}
