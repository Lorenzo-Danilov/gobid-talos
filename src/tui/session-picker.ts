import type { SelectorRenderOptions } from "./selector.js";
import { fitLine, oneLine, padLine, plainText, terminalWidth } from "./terminal-text.js";
import { tr } from "./i18n.js";
export interface SessionPickerHit { readonly row: number; readonly start: number; readonly end: number; readonly button: number }
export function sessionPickerLayout(rows: number, requested: number, comfy = false): { headerRows: number; pageSize: number; rowHeight: number; footerRows: number } {
  const headerRows = rows >= 14 ? 6 : 4;
  const footerRows = rows >= 10 ? 3 : 2;
  const rowHeight = comfy && rows >= 12 ? 2 : 1;
  return { headerRows, footerRows, rowHeight, pageSize: Math.max(1, Math.min(requested, Math.floor((rows - 1 - headerRows - footerRows) / rowHeight))) };
}
const reset = "\x1b[0m";
const gray = "\x1b[38;2;129;140;157m";
const colors = ["168;193;205", "183;183;212", "179;198;176", "205;182;177", "171;195;191"];
function titleColor(label: string): string {
  let hash = 0;
  for (const char of label) hash = (hash * 31 + char.codePointAt(0)!) >>> 0;
  return `\x1b[38;2;${colors[hash % colors.length]}m`;
}
export function renderSessionPicker<T>(opts: SelectorRenderOptions<T>, hits: SessionPickerHit[] = []): string[] {
  const width = Math.max(1, opts.columns - 2), height = Math.max(7, opts.rows ?? opts.pageSize + 8);
  const t = opts.theme, layout = sessionPickerLayout(height, opts.pageSize, opts.sessionComfy);
  const { pageSize: page, rowHeight } = layout;
  const row = (text: string) => " " + fitLine(text, width);
  const divider = row(t.muted("─".repeat(width)));
  const index = Math.max(0, Math.min(opts.index, opts.options.length - 1));
  const start = Math.max(0, Math.min(index - Math.floor(page / 2), opts.options.length - page));
  const visible = opts.options.slice(start, start + page);
  const chips = opts.sessionControls?.buttons ?? [{ label: "Cwd" }, { label: tr("Attive", "Active") }, { label: tr("Aggiornate", "Updated") }];
  let filters = t.muted(tr("Filtro: ", "Filter: "));
  const chipRow = layout.headerRows === 6 ? 2 : 1;
  for (const [button, chip] of chips.entries()) {
    if (button === 2) filters += t.muted(tr("Ordine: ", "Sort: "));
    const label = ` ${oneLine(chip.label)} `;
    const x = 2 + terminalWidth(filters);
    const selected = opts.sessionFocus === button;
    const code = selected ? "\x1b[48;2;255;255;255m\x1b[38;2;0;0;0m\x1b[1m" : "\x1b[48;2;40;45;57m\x1b[38;2;221;226;235m\x1b[1m";
    filters += code + label + reset + " ";
    if (chip.option) hits.push({ row: chipRow, start: x, end: x + terminalWidth(label) - 1, button });
  }
  const search = opts.query ? t.silver(oneLine(opts.query)) : t.muted(tr("Scrivi per cercare", "Type to search"));
  const lines = layout.headerRows === 6
    ? [row(t.bold(t.silver(opts.title))), divider, row(filters), "", row(t.muted("/ ") + search), divider]
    : [row(t.bold(t.silver(opts.title))), row(filters), row(t.muted("/ ") + search), divider];
  const ageWidth = Math.min(13, Math.max(4, Math.floor(width / 5)));
  for (const [offset, option] of visible.entries()) {
    const active = start + offset === index && (opts.sessionFocus ?? -1) < 0;
    const background = active ? "\x1b[48;2;255;255;255m\x1b[38;2;0;0;0m\x1b[1m"
      : `\x1b[48;2;${(start + offset) % 2 ? "29;33;45" : "18;23;34"}m\x1b[22m`;
    const marker = active ? "› " : "  ";
    const age = padLine(oneLine(option.age ?? ""), ageWidth);
    const title = fitLine(oneLine(option.label), Math.max(1, width - ageWidth - 3));
    const content = active ? marker + age + " " + title : gray + marker + age + " " + titleColor(option.label) + title;
    lines.push(row(background + content + " ".repeat(Math.max(0, width - terminalWidth(content))) + reset));
    if (rowHeight === 2) {
      const detail = fitLine("  " + oneLine(option.detail), width);
      lines.push(row(background + (active ? "" : gray) + detail + " ".repeat(Math.max(0, width - terminalWidth(detail))) + reset));
    }
  }
  if (!visible.length) lines.push(row(t.muted(tr("Nessuna sessione corrispondente", "No matching sessions"))));
  while (lines.length < height - 1 - layout.footerRows) lines.push("");
  const count = `${opts.options.length ? index + 1 : 0} / ${opts.options.length}`;
  const complete = opts.options.length ? `${Math.round(Math.min(opts.options.length, start + visible.length) / opts.options.length * 100)}%` : "0%";
  const meter = count + " · " + complete;
  lines.push(row(t.muted("─".repeat(Math.max(0, width - meter.length - 2))) + " " + t.muted(meter)));
  const actions = opts.sessionControls
    ? tr("Invio riprendi  ^a archivia/ripristina  Esc chiudi  Tab filtri", "enter resume  ^a archive/restore  esc exit  tab filters")
    : tr("Invio riprendi  Esc indietro  Tab dettagli", "enter resume  esc back  tab details");
  lines.push(row(t.silver(actions)));
  if (layout.footerRows >= 3) lines.push(row(t.muted(opts.sessionControls
    ? tr("^o compatta/comoda  ^t anteprima  ↑↓ scorri  PgUp/PgDn pagina", "^o comfy  ^t preview  ↑↓ browse  PgUp/PgDn page")
    : tr("↑↓ scorri  PgUp/PgDn pagina  Ctrl+U cancella ricerca", "↑↓ browse  PgUp/PgDn page  ctrl+u clear search"))));
  return lines.slice(0, height - 1).map(text => fitLine(text, opts.columns - 1));
}
