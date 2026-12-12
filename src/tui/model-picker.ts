import type { SelectOption, SelectorRenderOptions } from "./selector.js";
import { fitLine, oneLine, padLine, terminalWidth, wrapText } from "./terminal-text.js";
import { tr } from "./i18n.js";

export interface ModelPickerHit<T> {
  readonly row: number;
  readonly start: number;
  readonly end: number;
  readonly index?: number;
  readonly option?: SelectOption<T>;
  readonly effort?: string;
}

type PickerLine = { readonly header: string } | { readonly index: number };

const FAVORITE_MARK = "★";
const CURRENT_MARK = "●";
const ACTIVE_MARK = "›";

export function modelPickerLines<T>(options: readonly SelectOption<T>[], searching: boolean): readonly PickerLine[] {
  const sectioned = !searching && options.some(option => option.section !== undefined);
  const lines: PickerLine[] = [];
  let previous: string | undefined;
  for (const [index, option] of options.entries()) {
    const section = option.section ?? tr("Tutti i modelli", "All models");
    if (sectioned && section !== previous) {
      previous = section;
      lines.push({ header: section });
    }
    lines.push({ index });
  }
  return lines;
}

function windowStart(lines: readonly PickerLine[], selectedLine: number, page: number): number {
  const last = Math.max(0, lines.length - page);
  const start = Math.max(0, Math.min(selectedLine - Math.floor(page / 2), last));
  const headerAbove = start > 0 && "header" in lines[start - 1]!;
  return headerAbove && selectedLine < start - 1 + page ? start - 1 : start;
}

function contextLabel(value: number | undefined): string {
  return value === undefined ? " —" : ` ${(value / 1000).toLocaleString("en-US", { maximumFractionDigits: 1 })}k ctx`;
}

function price(value: number | undefined): string {
  return value === undefined ? "—" : `$${value.toLocaleString("en-US", { maximumFractionDigits: 4 })} / 1M`;
}

export function renderModelPicker<T>(opts: SelectorRenderOptions<T>, hits: ModelPickerHit<T>[] = [], layout = { headerRows: 3 }): string[] {
  const width = Math.max(1, opts.columns - 2);
  const height = Math.max(3, (opts.rows ?? opts.pageSize + 13) - 1);
  const t = opts.theme;
  const controls = opts.modelControls;
  const sideWidth = width >= 110 && height >= 8 ? Math.max(34, Math.min(46, Math.floor(width * 0.3))) : 0;
  const listWidth = sideWidth ? width - sideWidth - 2 : width;
  const row = (text: string, cells = width) => " " + fitLine(text, cells);
  const divider = row(t.muted("─".repeat(width)));
  const index = Math.max(0, Math.min(opts.index, opts.options.length - 1));
  const selected = opts.options[index];
  const searching = Boolean(opts.query);
  const isCurrent = (option: SelectOption<T> | undefined) => option !== undefined && (opts.currentKey !== undefined
    ? (option.key ?? String(option.value)) === opts.currentKey
    : opts.current !== undefined && option.value === opts.current);
  const marks = (option: SelectOption<T>, active: boolean) => `${active ? ACTIVE_MARK : " "}${isCurrent(option) ? CURRENT_MARK : " "} `;
  const title = (option: SelectOption<T>) => oneLine(option.label) + (controls?.isFavorite?.(option) ? ` ${FAVORITE_MARK}` : "");

  const lines: string[] = [
    row(t.bold(t.accent("/model"))),
    row(t.muted("/ ") + (opts.query ? t.silver(oneLine(opts.query)) : t.muted(tr("Cerca modelli", "Search models"))) + t.accent("▏")),
    divider,
  ];
  layout.headerRows = lines.length;

  const effortLevels = selected && controls?.efforts ? controls.efforts(selected) : [];
  const selectedEffort = selected && controls?.effort ? controls.effort(selected) : "";
  const effortWidth = effortLevels.reduce((sum, level) => sum + (level || "default").length + 3, 0) + 7;
  const effortBeside = effortLevels.length > 0 && width >= 90 && listWidth >= effortWidth + 28;
  const effortBelow = effortLevels.length > 0 && !effortBeside && height >= 9;
  const panelRows = sideWidth ? 0 : height >= 16 ? 5 : height >= 12 ? 2 : 0;
  const page = Math.max(1, height - 1 - lines.length - 1 - (effortBelow ? 1 : 0) - panelRows);

  const effortsRow = (prefix: string): string => {
    const compressed = effortWidth > listWidth - terminalWidth(prefix);
    let text = prefix + (effortBeside ? "Effort " : t.muted(width < 35 ? "E " : "Effort "));
    const focused = Math.max(0, effortLevels.indexOf(selectedEffort));
    const choices = compressed ? [
      ...(focused > 0 ? [{ level: effortLevels[focused - 1]!, label: "‹" }] : []),
      { level: effortLevels[focused]!, label: effortLevels[focused] || (width < 35 ? "def" : "default") },
      ...(focused < effortLevels.length - 1 ? [{ level: effortLevels[focused + 1]!, label: "›" }] : []),
    ] : effortLevels.map(level => ({ level, label: level || "default" }));
    const active = choices.findIndex(choice => choice.level === selectedEffort);
    for (const [position, { level, label }] of choices.entries()) {
      const segment = t.effortSegment?.(label, position, active, choices.length)
        ?? (position === active ? t.accent(t.bold(` ${label} ›`)) : t.muted(` ${label} ›`));
      const start = 2 + terminalWidth(text);
      const cells = terminalWidth(segment);
      if (terminalWidth(text) + cells > listWidth) break;
      hits.push({ row: lines.length, start, end: start + cells - 1, effort: level });
      text += segment;
    }
    return text;
  };

  const pickerLines = modelPickerLines(opts.options, searching);
  const selectedLine = Math.max(0, pickerLines.findIndex(line => "index" in line && line.index === index));
  const start = windowStart(pickerLines, selectedLine, page);
  const providerWidth = listWidth >= 50 ? Math.min(24, Math.floor(listWidth * 0.27)) : 0;
  const contextWidth = listWidth >= 75 ? 12 : 0;
  const reasoningWidth = listWidth >= 100 ? 14 : 0;
  const labelWidth = Math.max(1, listWidth - providerWidth - contextWidth - reasoningWidth - 5);
  for (const line of pickerLines.slice(start, start + page)) {
    if ("header" in line) {
      lines.push(row(t.bold(t.silver(oneLine(line.header))), listWidth));
      continue;
    }
    const option = opts.options[line.index]!;
    const active = line.index === index;
    const columns = marks(option, active) + padLine(title(option), labelWidth)
      + (contextWidth ? padLine(contextLabel(option.modelInfo?.context), contextWidth) : "")
      + (reasoningWidth ? padLine(option.modelInfo?.reasoning === true ? " Reasoning" : "", reasoningWidth) : "")
      + (providerWidth ? "  " + fitLine(oneLine(option.group ?? ""), providerWidth) : "");
    const content = padLine(active && effortBeside
      ? effortsRow(padLine(marks(option, active) + title(option), Math.max(20, listWidth - effortWidth)))
      : columns, listWidth);
    hits.push({ row: lines.length, start: 2, end: listWidth + 1, index: line.index });
    if (active) {
      lines.push(row(t.selected(content), listWidth));
      continue;
    }
    const fill = `\x1b[48;2;${line.index % 2 ? "32;37;46" : "23;28;36"}m\x1b[38;2;125;133;145m\x1b[22m`;
    lines.push(row(t.stripe?.(content, line.index) ?? (fill + content + "\x1b[0m"), listWidth));
  }
  if (!opts.options.length) lines.push(row(t.muted(tr(" Nessun risultato. Modifica la ricerca.", " No results. Change your search.")), listWidth));
  while (lines.length < page + layout.headerRows) lines.push("");
  if (effortBelow) lines.push(row(effortsRow(""), listWidth));

  lines.push(row(t.muted(`${opts.options.length ? index + 1 : 0} / ${opts.options.length}`
    + (opts.totalCount !== undefined && opts.totalCount !== opts.options.length ? ` · ${opts.totalCount} ${tr("totali", "total")}` : "")), listWidth));
  if (sideWidth) {
    const side: string[] = [];
    if (selected) {
      const info = selected.modelInfo;
      const provider = [oneLine(selected.group ?? ""), isCurrent(selected) ? tr("Attuale", "Current") : ""].filter(Boolean).join(" · ");
      side.push(...wrapText(oneLine(selected.label), sideWidth, true).map(text => t.bold(t.silver(text))));
      if (provider) side.push(t.muted(fitLine(provider, sideWidth)));
      const detail = selected.detail.split(" · ").map(part => part.trim()).filter(Boolean);
      if (detail.length) side.push("", ...detail.flatMap(part => wrapText(part, sideWidth, true)).map(text => t.muted(text)));
      if (info) {
        const label = Math.min(14, Math.floor(sideWidth / 2));
        side.push("", ...([["Input", "input"], [tr("Input cache", "Cached input"), "cache_read"], ["Output", "output"]] as const)
          .map(([name, key]) => t.muted(padLine(name, label)) + t.bold(price(info.cost[key]))),
          ...wrapText(tr("Listino API · non il costo dell’abbonamento", "API list price · not subscription charges"), sideWidth, true).map(text => t.dim(text)));
      }
    }
    for (let i = layout.headerRows; i < lines.length; i++) {
      lines[i] = padLine(lines[i]!, listWidth + 1) + t.muted("│") + " " + fitLine(side[i - layout.headerRows] ?? "", sideWidth - 1);
    }
  }
  if (panelRows > 0) {
    const panel: string[] = [divider];
    if (selected) {
      panel.push(row(t.bold(t.silver(oneLine(selected.label))) + (isCurrent(selected) ? t.muted(" · " + tr("Attuale", "Current")) : "")
        + (width >= 60 && selected.detail ? t.muted(" · " + oneLine(selected.detail)) : "")));
      const info = selected.modelInfo;
      if (panelRows >= 5 && info && width >= 45) {
        const cell = Math.floor(width / 3);
        panel.push(row(t.muted(padLine("Input", cell) + padLine(tr("Input cache", "Cached input"), cell) + "Output")),
          row(t.bold(padLine(price(info.cost["input"]), cell) + padLine(price(info.cost["cache_read"]), cell) + price(info.cost["output"]))),
          row(t.dim(tr("Listino API · non il costo dell’abbonamento", "API list price · not subscription charges"))));
      }
    }
    while (panel.length < panelRows) panel.push("");
    lines.push(...panel);
  }

  const footer = width < 36 ? tr("↑↓ · Invio · Esc", "↑↓ · Enter · Esc")
    : width < 75 || !controls ? tr("↑↓ scegli · ←→ effort · Invio · Esc", "↑↓ select · ←→ effort · Enter · Esc")
    : tr("↑↓ scegli · ←→ effort · Invio conferma · Ctrl+F preferito · Ctrl+A collega provider · Esc",
      "↑↓ select · ←→ effort · Enter confirm · Ctrl+F favorite · Ctrl+A connect provider · Esc");
  const body = lines.slice(0, height - 1);
  while (body.length < height - 1) body.push("");
  for (let i = hits.length - 1; i >= 0; i--) if (hits[i]!.row >= height - 1) hits.splice(i, 1);
  return [...body, row(t.muted(footer))];
}
