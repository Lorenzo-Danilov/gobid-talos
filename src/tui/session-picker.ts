import type { SelectorRenderOptions } from "./selector.js";
import { fitLine, oneLine, padLine, terminalWidth } from "./terminal-text.js";
import { chipFace, filledRow, fitKeyHints, ink, paintSpans, spread, themePanel, type Span } from "./panel-kit.js";
import { tr } from "./i18n.js";
export interface SessionPickerHit { readonly row: number; readonly start: number; readonly end: number; readonly button: number }
export function sessionPickerLayout(rows: number, requested: number, comfy = false): { headerRows: number; pageSize: number; rowHeight: number; footerRows: number } {
  const headerRows = rows >= 14 ? 6 : 4;
  const footerRows = rows >= 10 ? 3 : 2;
  const rowHeight = comfy && rows >= 12 ? 2 : 1;
  return { headerRows, footerRows, rowHeight, pageSize: Math.max(1, Math.min(requested, Math.floor((rows - 1 - headerRows - footerRows) / rowHeight))) };
}
export function renderSessionPicker<T>(opts: SelectorRenderOptions<T>, hits: SessionPickerHit[] = []): string[] {
  const width = Math.max(1, opts.columns - 2), height = Math.max(7, opts.rows ?? opts.pageSize + 8);
  const p = themePanel(opts.theme), layout = sessionPickerLayout(height, opts.pageSize, opts.sessionComfy);
  const { pageSize: page, rowHeight } = layout;
  const row = (spans: readonly Span[], fill = p.base) => " " + paintSpans(spans, width, fill, p.text);
  const raw = (text: string, fill = p.base) => " " + filledRow(text, width, fill, p.text);
  const divider = row([{ text: "─".repeat(width), fg: p.line }]);
  const index = Math.max(0, Math.min(opts.index, opts.options.length - 1));
  const start = Math.max(0, Math.min(index - Math.floor(page / 2), opts.options.length - page));
  const visible = opts.options.slice(start, start + page);
  const chips = opts.sessionControls?.buttons ?? [{ label: "Cwd" }, { label: tr("Attive", "Active") }, { label: tr("Aggiornate", "Updated") }];
  let filters = " " + ink(p.faint, tr("Filtro: ", "Filter: "));
  const chipRow = layout.headerRows === 6 ? 2 : 1;
  for (const [button, chip] of chips.entries()) {
    if (button === 2) filters += ink(p.faint, " " + tr("Ordine: ", "Sort: "));
    const label = ` ${oneLine(chip.label)} `;
    const x = 1 + terminalWidth(filters);
    filters += chipFace(label, opts.sessionFocus === button, p) + " ";
    if (chip.option) hits.push({ row: chipRow, start: x, end: x + terminalWidth(label) - 1, button });
  }
  const searchBox: Span[] = opts.query
    ? [{ text: " ⌕ ", fg: p.accent, bg: p.chip }, { text: oneLine(opts.query) + " ", bg: p.chip }]
    : [{ text: " ⌕ ", fg: p.muted, bg: p.chip }, { text: tr("Scrivi per cercare", "Type to search") + " ", fg: p.faint, bg: p.chip }];
  const search = row([{ text: " " }, ...searchBox]);
  const count = `${opts.options.length ? index + 1 : 0} / ${opts.options.length}`;
  const title = row(spread([{ text: " ◆ ", fg: p.accent }, { text: oneLine(opts.title), bold: true }], [{ text: count + " ", fg: p.muted }], width), p.header);
  const lines = layout.headerRows === 6 ? [title, divider, raw(filters), row([]), search, divider] : [title, raw(filters), search, divider];
  const ageWidth = Math.min(13, Math.max(4, Math.floor(width / 5)));
  for (const [offset, option] of visible.entries()) {
    const active = start + offset === index && (opts.sessionFocus ?? -1) < 0;
    const fill = active ? p.focus : (start + offset) % 2 ? p.card : p.base;
    const age = padLine(oneLine(option.age ?? ""), ageWidth);
    const label = fitLine(oneLine(option.label), Math.max(1, width - ageWidth - 3));
    lines.push(row([{ text: active ? "› " : "  ", fg: p.accent, bold: true }, { text: age, fg: active ? p.text : p.faint },
      { text: " " }, { text: label, fg: p.text, bold: active }], fill));
    if (rowHeight === 2) lines.push(row([{ text: "  " + oneLine(option.detail), fg: p.muted }], fill));
  }
  if (!visible.length) lines.push(row([{ text: "  " + tr("Nessuna sessione corrispondente", "No matching sessions"), fg: p.muted }]));
  while (lines.length < height - 1 - layout.footerRows) lines.push(row([]));
  const complete = opts.options.length ? `${Math.round(Math.min(opts.options.length, start + visible.length) / opts.options.length * 100)}%` : "0%";
  const meter = count + " · " + complete;
  lines.push(row([{ text: "─".repeat(Math.max(0, width - meter.length - 2)), fg: p.line }, { text: " " + meter, fg: p.faint }]));
  const actions: (readonly [string, string])[] = opts.sessionControls
    ? [[tr("Invio", "Enter"), tr("riprendi", "resume")], ["^A", tr("archivia/ripristina", "archive/restore")], ...(opts.sessionControls.pin ? [["^F", tr("fissa/togli", "pin/unpin")] as const] : []), ["Tab", tr("filtri", "filters")], ["Esc", tr("chiudi", "close")]]
    : [[tr("Invio", "Enter"), tr("riprendi", "resume")], ["Tab", tr("dettagli", "details")], ["Esc", tr("indietro", "back")]];
  lines.push(row([{ text: " " }, ...fitKeyHints(actions, p, width - 2)]));
  if (layout.footerRows >= 3) lines.push(row([{ text: " " }, ...fitKeyHints(opts.sessionControls
    ? [["^O", tr("compatta/comoda", "compact/comfy")], ["^T", tr("anteprima", "preview")], ["PgUp/PgDn", tr("pagina", "page")]]
    : [["↑↓", tr("scorri", "scroll")], ["PgUp/PgDn", tr("pagina", "page")], ["Ctrl+U", tr("pulisci", "clear")]], p, width - 2)]));
  return lines.slice(0, height - 1).map(text => fitLine(text, opts.columns - 1));
}
