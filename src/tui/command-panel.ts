import type { SelectOption, SelectorRenderOptions } from "./selector.js";
import { bannerLines, isCurrent, optionDetailLines } from "./selector.js";
import { settingSegments } from "./setting-segments.js";
import { fitLine, oneLine, terminalWidth, wrapText } from "./terminal-text.js";
import { tr } from "./i18n.js";
import { panelTitle, plainAction } from "./panel-titles.js";
import { themePanel, clipSpans, detailCard, fitKeyHints, paintSpans, scrollMark, spanWidth, spread, toneColor,
  type PanelPalette, type Span } from "./panel-kit.js";
import { bgRgb } from "./rgb.js";

export interface CommandHit {
  readonly row: number;
  readonly index: number;
  readonly start?: number;
  readonly end?: number;
  readonly value?: string;
}

const PANE_MIN_COLUMNS = 110;
const SEARCH_MIN_OPTIONS = 8;
const FOOTER_ROWS = 3;

type BodyRow = { readonly kind: "group"; readonly label: string } | { readonly kind: "option"; readonly index: number } | { readonly kind: "gap" };

function bodyRows<T>(options: readonly SelectOption<T>[]): readonly BodyRow[] {
  const groups = new Set(options.map(option => option.group ?? ""));
  if (groups.size < 2) return options.map((_, index) => ({ kind: "option", index }));
  const rows: BodyRow[] = [];
  let group: string | undefined;
  options.forEach((option, index) => {
    const label = option.group ?? "";
    if (label !== group) { if (group !== undefined) rows.push({ kind: "gap" }); rows.push({ kind: "group", label }); group = label; }
    rows.push({ kind: "option", index });
  });
  return rows;
}

function windowStart(rows: readonly BodyRow[], index: number, page: number): number {
  const at = Math.max(0, rows.findIndex(row => row.kind === "option" && row.index === index));
  let start = Math.max(0, Math.min(at - Math.floor(page / 2), rows.length - page));
  if (start > 0 && rows[start - 1]?.kind === "group" && at - start + 1 < page) start--;
  return start;
}

function keyPairs<T>(opts: SelectorRenderOptions<T>, scrollable: boolean, more: boolean): readonly (readonly [string, string])[] {
  if (opts.messageView) return scrollable ? [["↑↓", tr("scorri", "scroll")], ["Esc", tr("chiudi", "close")]] : [["Esc", tr("chiudi", "close")]];
  if (opts.details) return [["↑↓", tr("scorri", "scroll")], ["Tab", tr("elenco", "list")], [tr("Invio", "Enter"), tr("apri", "open")], ["Esc", tr("indietro", "back")]];
  if (opts.rowControls) return [["↑↓", tr("scegli", "select")], ["←→", tr("regola", "adjust")], [tr("Invio", "Enter"), tr("apri", "open")], ["Esc", tr("indietro", "back")]];
  return [["↑↓", tr("scegli", "select")], [tr("Invio", "Enter"), tr("apri", "open")], ...(more ? [["Tab", tr("leggi tutto", "read all")] as const] : []), ["Esc", tr("indietro", "back")],
    ...(opts.query ? [["Ctrl+U", tr("pulisci", "clear")] as const] : [])];
}

function controlLabel<T>(opts: SelectorRenderOptions<T>, option: SelectOption<T>): string {
  const controls = opts.rowControls!;
  return controls.label?.(controls.current(option)) ?? (controls.current(option) || "default");
}

function optionRow<T>(opts: SelectorRenderOptions<T>, option: SelectOption<T>, index: number, width: number, labelWidth: number,
  p: PanelPalette, row: number, hits: CommandHit[], pane: boolean): string {
  const active = index === opts.index, current = isCurrent(option, opts.current, opts.currentKey);
  const fill = active ? p.focus : p.base;
  const action = plainAction(option.label), button = action !== option.label;
  const labelInk = toneColor(option.tone ?? (button ? "action" : undefined), p) ?? (opts.accentRows && (active || !p.neutral) ? p.accent : p.text);
  const head: Span[] = [{ text: active ? "›" : " ", fg: p.accent, bold: true }, { text: current ? "● " : "  ", fg: p.accent }];
  const label = clipSpans([{ text: oneLine(action), fg: labelInk, bold: active },
    ...(option.hint && !pane ? [{ text: " " + oneLine(option.hint), fg: p.faint }] : [])], labelWidth);
  const prefix = [...head, ...label, { text: " ".repeat(Math.max(0, labelWidth - spanWidth(label))) }, { text: "  " }];
  const values = opts.rowControls?.values(option) ?? [];
  hits.push({ row, index, start: 0, end: width });
  if (active && values.length) {
    const prefixWidth = spanWidth(prefix);
    const segments = settingSegments(values, opts.rowControls!.current(option), Math.max(1, width - prefixWidth - 1), opts.theme, opts.rowControls!.label);
    for (const hit of segments.hits) hits.push({ row, index, start: prefixWidth + hit.start, end: prefixWidth + hit.end, value: hit.value });
    const rest = Math.max(0, width - prefixWidth - terminalWidth(segments.text));
    return paintSpans(prefix, prefixWidth, fill, p.text) + segments.text + "\x1b[0m" + bgRgb(fill) + " ".repeat(rest) + "\x1b[0m";
  }
  const description = values.length ? `${controlLabel(opts, option)} · ${option.detail}` : option.detail;
  const detailRoom = width - spanWidth(prefix);
  const detail: Span[] = detailRoom > 2 && (!opts.selectedDetailsOnly || active) ? [{ text: fitLine(oneLine(description), detailRoom), fg: active ? p.text : p.muted }] : [];
  return paintSpans([...prefix, ...detail], width, fill, p.text);
}

function paneRows<T>(opts: SelectorRenderOptions<T>, option: SelectOption<T> | undefined, width: number, height: number, p: PanelPalette): readonly string[] {
  if (!option) return Array.from({ length: height }, () => paintSpans([], width, p.card, p.text));
  const values = opts.rowControls?.values(option) ?? [];
  const current = values.length ? opts.rowControls!.current(option) : "";
  const lines = detailCard([
    ...(option.hint ? [{ text: option.hint, tone: "chip" as const }, { text: "" }] : []),
    { text: option.detail },
    ...(option.note ? [{ text: "" }, { text: option.note, tone: "muted" as const }] : []),
    ...(values.length ? [{ text: "" }, ...values.map(value => ({ text: (value === current ? "● " : "○ ") + (opts.rowControls!.label?.(value) ?? value), tone: value === current ? "accent" as const : "muted" as const }))] : []),
  ], width, p);
  const title = paintSpans(spread([{ text: "  " }, { text: oneLine(plainAction(option.label)), bold: true, fg: toneColor(option.tone, p) ?? p.text }],
    isCurrent(option, opts.current, opts.currentKey) ? [{ text: "● " + tr("in uso", "in use") + "  ", fg: p.accent }] : [], width), width, p.header, p.text);
  const body = [paintSpans([], width, p.card, p.text), ...lines.map(spans => paintSpans(spans, width, p.card, p.text))];
  if (body.length > height - 1) body.splice(height - 2, body.length, paintSpans([{ text: "  …  Tab " + tr("per leggere tutto", "to read it all"), fg: p.faint }], width, p.card, p.text));
  while (body.length < height - 1) body.push(paintSpans([], width, p.card, p.text));
  return [title, ...body].slice(0, height);
}

function optionText<T>(opts: SelectorRenderOptions<T>, option: SelectOption<T>): string {
  return oneLine((opts.rowControls?.values(option) ?? []).length ? `${controlLabel(opts, option)} · ${option.detail}` : option.detail);
}

export function commandDetailPage(rows: number, bannerRows: number, messageView = false): number {
  return Math.max(1, rows - 1 - (messageView ? 2 : 3) - FOOTER_ROWS - bannerRows);
}

export function renderCommandPanel<T>(opts: SelectorRenderOptions<T>, hits: CommandHit[] = []): string[] {
  const p = themePanel(opts.theme);
  const W = Math.max(1, opts.columns - 1), H = Math.max(1, (opts.rows ?? 24) - 1);
  const line = (spans: readonly Span[], fill = p.base): string => paintSpans(spans, W, fill, p.text);
  const options = opts.options, selected = options[opts.index], reading = Boolean(opts.details || opts.messageView);
  const count = options.length, total = opts.totalCount ?? count;
  const { title, command } = panelTitle(opts.title);
  const found = total !== count ? tr("{count} di {total}", "{count} of {total}", { count, total }) : command;
  const header = line(spread([{ text: "  ◆ ", fg: p.accent }, { text: title, bold: true }], !opts.messageView && found ? [{ text: found + "  ", fg: p.muted }] : [], W), p.header);
  const banner = bannerLines(opts, opts.columns, opts.rows ?? 24).map(row => "\x1b[0m" + bgRgb(p.base) + fitLine(row, W) + "\x1b[0m");
  const lead: string[] = [];
  if (reading) {
    if (opts.details && !opts.messageView && selected) lead.push(line([{ text: "  " }, { text: oneLine(plainAction(selected.label)), bold: true }, ...(selected.hint ? [{ text: "  " + oneLine(selected.hint), fg: p.faint }] : [])]));
    lead.push(line([]));
  } else {
    const tall = H >= 14;
    if (opts.hint) lead.push(...wrapText(oneLine(opts.hint), Math.max(8, W - 6), true).slice(0, tall ? 2 : 1).map(text => line([{ text: "    " + text, fg: p.muted }])));
    if (opts.query || opts.query !== undefined && total >= SEARCH_MIN_OPTIONS) {
      const width = Math.min(W - 4, 72);
      const box: Span[] = opts.query
        ? [{ text: " ⌕ ", fg: p.accent, bg: p.chip }, { text: fitLine(oneLine(opts.query), width - 5), fg: p.text, bg: p.chip }, { text: "▏", fg: p.accent, bg: p.chip }]
        : [{ text: " ⌕ ", fg: p.muted, bg: p.chip }, { text: fitLine(opts.searchPlaceholder ?? tr("Scrivi per cercare", "Type to search"), width - 5), fg: p.faint, bg: p.chip }];
      if (lead.length && tall) lead.push(line([]));
      lead.push(line([{ text: "  " }, ...box, { text: " ".repeat(Math.max(0, width - spanWidth(box))), bg: p.chip }]));
    }
    if (tall || !lead.length) lead.push(line([]));
  }
  const top = 1 + lead.length + banner.length, page = Math.max(1, H - top - FOOTER_ROWS);
  let body: string[];
  let scrollable = false, position = "", status = "", more = false;
  if (reading) {
    const all = optionDetailLines(opts, selected, W - 4);
    const offset = Math.max(0, Math.min(opts.detailOffset ?? 0, Math.max(0, all.length - page)));
    scrollable = all.length > page;
    body = all.slice(offset, offset + page).map((text, i) => paintSpans([{ text: "  " }, { text, fg: p.text }, { text: " " }], W - 1, p.base, p.text)
      + paintSpans([scrollMark(i, page, offset, all.length, p)], 1, p.base, p.text));
    position = scrollable ? `${offset + 1}–${Math.min(all.length, offset + page)} / ${all.length}` : "";
  } else {
    const labelRoom = (width: number, hinted: boolean): number => Math.min(
      Math.max(0, ...options.map(option => terminalWidth(oneLine(plainAction(option.label) + (hinted && option.hint ? " " + option.hint : ""))))),
      options.every(option => !option.detail) ? width - 4 : Math.max(10, Math.floor((width - 4) * Math.max(0.45, Math.min(0.9, opts.labelRatio ?? 0.45)))));
    const cut = (width: number, label: number) => options.filter(option => terminalWidth(optionText(opts, option)) > width - label - 5).length;
    const wideLabel = labelRoom(W - 1, true);
    const pane = W >= PANE_MIN_COLUMNS && count > 0 && (options.some(option => option.note) || cut(W - 1, wideLabel) > options.length / 5);
    const listWidth = pane ? Math.max(44, Math.min(Math.floor(W * 0.56), W - 40)) : W;
    const paneWidth = pane ? W - listWidth - 1 : 0, inner = listWidth - 1;
    const rows = bodyRows(options), start = windowStart(rows, opts.index, page);
    const labelWidth = pane ? labelRoom(inner, false) : wideLabel;
    const side = pane ? paneRows(opts, selected, paneWidth, page, p) : [];
    more = !!selected && (!pane && (!!selected.note || terminalWidth(optionText(opts, selected)) > inner - labelWidth - 5) || side.some(row => row.includes("  …  Tab ")));
    if (selected && !pane && (more || opts.rowControls?.values(selected).length)) status = oneLine(selected.detail);
    body = Array.from({ length: page }, (_, i) => {
      const item = rows[start + i];
      const left = !item ? (i === 0 && !count ? paintSpans([{ text: "   " + tr("Nessun risultato. Modifica la ricerca.", "No results. Change your search."), fg: p.muted }], inner, p.base, p.text) : paintSpans([], inner, p.base, p.text))
        : item.kind === "gap" ? paintSpans([], inner, p.base, p.text)
        : item.kind === "group" ? paintSpans([{ text: "  " + item.label.toUpperCase(), fg: p.faint, bold: true }], inner, p.base, p.text)
        : optionRow(opts, options[item.index]!, item.index, inner, labelWidth, p, top + i, hits, pane);
      const mark = paintSpans([scrollMark(i, page, start, rows.length, p)], 1, p.base, p.text);
      return left + mark + (pane ? paintSpans([], 1, p.base, p.text) + (side[i] ?? "") : "");
    });
    position = rows.length > page ? `${opts.index + 1}/${count}` : "";
  }
  const right: Span[] = position ? [{ text: position + "  ", fg: p.faint }] : [];
  const note = line([{ text: "    " }, opts.controlError ? { text: oneLine(opts.controlError), fg: p.error } : { text: status, fg: p.muted }]);
  const keys = line(spread([{ text: "  " }, ...fitKeyHints(keyPairs(opts, scrollable, more), p, Math.max(0, W - spanWidth(right) - 4))], right, W));
  const lines = [header, ...lead, ...banner, ...body];
  while (lines.length < H - FOOTER_ROWS) lines.push(line([]));
  lines.push(note, line([{ text: "─".repeat(W), fg: p.line }]), keys);
  return lines.slice(0, H);
}
