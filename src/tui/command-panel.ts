import type { SelectOption, SelectorRenderOptions } from "./selector.js";
import { bannerLines, isCurrent, optionDetailLines } from "./selector.js";
import { settingSegments } from "./setting-segments.js";
import { fitLine, oneLine, terminalWidth } from "./terminal-text.js";
import { tr } from "./i18n.js";
import { themePanel, bgRgb, clipSpans, detailCard, fitKeyHints, paintSpans, scrollMark, spanWidth, spread, toneColor,
  type PanelPalette, type Span } from "./panel-kit.js";

export interface CommandHit {
  readonly row: number;
  readonly index: number;
  readonly start?: number;
  readonly end?: number;
  readonly value?: string;
}

const PANE_MIN_COLUMNS = 110;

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

function keyPairs<T>(opts: SelectorRenderOptions<T>, scrollable: boolean): readonly (readonly [string, string])[] {
  if (opts.messageView) return scrollable ? [["↑↓", tr("scorri", "scroll")], ["Esc", tr("chiudi", "close")]] : [["Esc", tr("chiudi", "close")]];
  if (opts.details) return [["↑↓", tr("scorri", "scroll")], ["Tab", tr("elenco", "list")], ["Invio", tr("apri", "open")], ["Esc", tr("indietro", "back")]];
  if (opts.rowControls) return [["↑↓", tr("scegli", "select")], ["←→", tr("regola", "adjust")], ["Invio", tr("apri", "open")], ["Esc", tr("indietro", "back")]];
  return [["↑↓", tr("scegli", "select")], ["Invio", tr("apri", "open")], ["Tab", tr("dettagli", "details")], ["Esc", tr("indietro", "back")],
    ...(opts.query ? [["Ctrl+U", tr("pulisci", "clear")] as const] : [])];
}

function statusText<T>(opts: SelectorRenderOptions<T>, selected: SelectOption<T> | undefined): string {
  return (opts.rowControls && selected ? selected.detail : opts.hint)
    ?? (selected ? `${selected.label}${selected.hint ? ` ${selected.hint}` : ""}` : tr("Nessun risultato", "No results"));
}

function controlLabel<T>(opts: SelectorRenderOptions<T>, option: SelectOption<T>): string {
  const controls = opts.rowControls!;
  return controls.label?.(controls.current(option)) ?? (controls.current(option) || "default");
}

function optionRow<T>(opts: SelectorRenderOptions<T>, option: SelectOption<T>, index: number, width: number, labelWidth: number,
  p: PanelPalette, row: number, hits: CommandHit[]): string {
  const active = index === opts.index, current = isCurrent(option, opts.current, opts.currentKey);
  const fill = active ? p.focus : p.base;
  const labelInk = toneColor(option.tone, p) ?? (opts.accentRows && (active || !p.neutral) ? p.accent : p.text);
  const head: Span[] = [{ text: active ? "›" : " ", fg: p.accent, bold: true }, { text: current ? "● " : "  ", fg: p.accent }];
  const label = clipSpans([{ text: oneLine(option.label), fg: labelInk, bold: active },
    ...(option.hint ? [{ text: " " + oneLine(option.hint), fg: p.faint }] : [])], labelWidth);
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
    ...(option.hint ? [{ text: option.hint, tone: "chip" as const }] : []),
    ...(option.group ? [{ text: option.group, tone: "accent" as const }] : []),
    { text: "" },
    { text: option.detail },
    ...(option.note ? [{ text: "" }, { text: option.note, tone: "muted" as const }] : []),
    ...(values.length ? [{ text: "" }, ...values.map(value => ({ text: (value === current ? "● " : "○ ") + (opts.rowControls!.label?.(value) ?? value), tone: value === current ? "accent" as const : "muted" as const }))] : []),
  ], width, p);
  const title = paintSpans(spread([{ text: "  " }, { text: oneLine(option.label), bold: true, fg: toneColor(option.tone, p) ?? p.text }],
    isCurrent(option, opts.current, opts.currentKey) ? [{ text: "● " + tr("in uso", "in use") + "  ", fg: p.accent }] : [], width), width, p.header, p.text);
  const body = [paintSpans([], width, p.card, p.text), ...lines.map(spans => paintSpans(spans, width, p.card, p.text))];
  if (body.length > height - 1) body.splice(height - 2, body.length, paintSpans([{ text: "  …  Tab " + tr("per leggere tutto", "to read it all"), fg: p.faint }], width, p.card, p.text));
  while (body.length < height - 1) body.push(paintSpans([], width, p.card, p.text));
  return [title, ...body].slice(0, height);
}

export function renderCommandPanel<T>(opts: SelectorRenderOptions<T>, hits: CommandHit[] = []): string[] {
  const p = themePanel(opts.theme);
  const W = Math.max(1, opts.columns - 1), H = Math.max(1, (opts.rows ?? 24) - 1);
  const line = (spans: readonly Span[], fill = p.base): string => paintSpans(spans, W, fill, p.text);
  const rule = line([{ text: "─".repeat(W), fg: p.line }]);
  const options = opts.options, selected = options[opts.index];
  const count = options.length, total = opts.totalCount ?? count;
  const countLabel = total !== count ? `${count} / ${total}` : `${count} ${count === 1 ? tr("voce", "item") : tr("voci", "items")}`;
  const header = line(spread([{ text: "  ◆ ", fg: p.accent }, { text: oneLine(opts.title), bold: true }],
    opts.messageView ? [] : [{ text: countLabel + "  ", fg: p.muted }], W), p.header);
  const banner = bannerLines(opts, opts.columns, opts.rows ?? 24).map(row => "\x1b[0m" + bgRgb(p.base) + fitLine(row, W) + "\x1b[0m");
  const page = Math.max(1, H - 7 - banner.length);
  const showSearch = !opts.messageView && !opts.details;
  const searchWidth = Math.min(W - 4, 72);
  const searchBox: Span[] = opts.query
    ? [{ text: " ⌕ ", fg: p.accent, bg: p.chip }, { text: fitLine(oneLine(opts.query), searchWidth - 5), fg: p.text, bg: p.chip }, { text: "▏", fg: p.accent, bg: p.chip }]
    : [{ text: " ⌕ ", fg: p.muted, bg: p.chip }, { text: fitLine(opts.searchPlaceholder ?? tr("Cerca un comando", "Search commands"), searchWidth - 5), fg: p.faint, bg: p.chip }];
  const search = showSearch ? line([{ text: "  " }, ...searchBox, { text: " ".repeat(Math.max(0, searchWidth - spanWidth(searchBox))), bg: p.chip }])
    : opts.details && selected ? line([{ text: "  " }, { text: oneLine(selected.label), bold: true }, ...(selected.hint ? [{ text: "  " + oneLine(selected.hint), fg: p.faint }] : [])])
    : line([]);
  const top = 4 + banner.length;
  let body: string[];
  let scrollable = false, position = "";
  if (opts.details || opts.messageView) {
    const all = optionDetailLines(opts, selected, W - 4);
    const offset = Math.max(0, Math.min(opts.detailOffset ?? 0, Math.max(0, all.length - page)));
    scrollable = all.length > page;
    body = all.slice(offset, offset + page).map((text, i) => paintSpans([{ text: "  " }, { text, fg: p.text }, { text: " " }], W - 1, p.base, p.text)
      + paintSpans([scrollMark(i, page, offset, all.length, p)], 1, p.base, p.text));
    position = scrollable ? `${offset + 1}–${Math.min(all.length, offset + page)} / ${all.length}` : "";
  } else {
    const pane = W >= PANE_MIN_COLUMNS && count > 0;
    const listWidth = pane ? Math.max(44, Math.min(Math.floor(W * 0.56), W - 40)) : W;
    const paneWidth = pane ? W - listWidth - 1 : 0;
    const rows = bodyRows(options), start = windowStart(rows, opts.index, page);
    const inner = listWidth - 1;
    const maxLabel = Math.max(0, ...options.map(option => terminalWidth(oneLine(option.label + (option.hint ? " " + option.hint : "")))));
    const labelWidth = Math.min(maxLabel, Math.max(10, Math.floor((inner - 4) * Math.max(0.3, Math.min(0.9, opts.labelRatio ?? 0.42)))));
    const side = pane ? paneRows(opts, selected, paneWidth, page, p) : [];
    body = Array.from({ length: page }, (_, i) => {
      const item = rows[start + i];
      const left = !item ? (i === 0 && !count ? paintSpans([{ text: "   " + tr("Nessun risultato. Modifica la ricerca.", "No results. Change your search."), fg: p.muted }], inner, p.base, p.text) : paintSpans([], inner, p.base, p.text))
        : item.kind === "gap" ? paintSpans([], inner, p.base, p.text)
        : item.kind === "group" ? paintSpans([{ text: "  " + item.label.toUpperCase(), fg: p.faint, bold: true }], inner, p.base, p.text)
        : optionRow(opts, options[item.index]!, item.index, inner, labelWidth, p, top + i, hits);
      const mark = paintSpans([scrollMark(i, page, start, rows.length, p)], 1, p.base, p.text);
      return left + mark + (pane ? paintSpans([], 1, p.base, p.text) + (side[i] ?? "") : "");
    });
    position = count ? `${opts.index + 1}/${count}` : "0";
  }
  const status = opts.messageView ? line([]) : line([{ text: "  " },
    opts.controlError ? { text: oneLine(opts.controlError), fg: p.error } : { text: oneLine(statusText(opts, selected)), fg: p.muted }]);
  const right: Span[] = position ? [{ text: position + "  ", fg: p.faint }] : [];
  const keys = line(spread([{ text: "  " }, ...fitKeyHints(keyPairs(opts, scrollable), p, Math.max(0, W - spanWidth(right) - 4))], right, W));
  const lines = [header, rule, search, rule, ...banner, ...body];
  while (lines.length < H - 3) lines.push(line([]));
  lines.push(rule, status, keys);
  return lines.slice(0, H);
}
