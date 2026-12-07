import type { SelectorRenderOptions } from "./selector.js";
import { fitLine, oneLine, padLine, wrapText, terminalWidth } from "./terminal-text.js";
import { tr } from "./i18n.js";
import { reviewButton, reviewRow } from "./review-style.js";

export interface ModelPickerHit<T> {
  readonly row: number; readonly start: number; readonly end: number;
  readonly index?: number;
  readonly provider?: number;
  readonly option?: import("./selector.js").SelectOption<T>; readonly effort?: string;
}

export function renderModelPicker<T>(opts: SelectorRenderOptions<T>, hits: ModelPickerHit<T>[] = [], layout = { headerRows: 4 }): string[] {
  const width = Math.max(1, opts.columns - 2);
  const height = Math.max(3, (opts.rows ?? opts.pageSize + 13) - 1);
  const t = opts.theme;
  const row = (text: string) => " " + fitLine(text, width);
  const divider = row(t.muted("─".repeat(width)));
  let page = Math.max(1, Math.min(opts.pageSize, height - 6));
  const index = Math.max(0, Math.min(opts.index, opts.options.length - 1));
  let start = Math.max(0, Math.min(index - Math.floor(page / 2), opts.options.length - page));
  const selected = opts.options[index];
  const current = (option: typeof selected) => option && (opts.currentKey !== undefined
    ? (option.key ?? String(option.value)) === opts.currentKey
    : opts.current !== undefined && option.value === opts.current);
  const controls = opts.modelControls;
  const lines: string[] = [];
  if (controls) {
    let header = t.bold(t.accent("/model"));
    if (controls.connect) {
      const connect = fitLine("[ " + tr("Collega provider", "Connect provider") + " ]", width);
      const left = padLine("/model", Math.max(0, width - terminalWidth(connect) - 1));
      const start = 2 + terminalWidth(left) + 1;
      hits.push({ row: 0, start, end: start + terminalWidth(connect) - 1, option: controls.connect });
      const connectHover = opts.modelHover?.row === 0 && opts.modelHover.x >= start;
      header = t.bold(t.accent(left)) + " " + reviewButton(connect, false, connectHover);
    }
    lines.push(row(header),
      row(t.muted("/ ") + (opts.query ? t.silver(oneLine(opts.query)) : t.muted(tr("Cerca modelli", "Search models")))
        + ((opts.modelProviderIndex ?? -1) < 0 ? t.accent("▏") : "")), divider,
      row(t.bold(t.silver("Provider")) + t.muted(` · ${controls.providers.length}`)));
    const providerRoom = Math.max(1, Math.min(controls.providers.length, Math.floor(height / 4), height - 12));
    let providerStart = Math.max(0, Math.min(opts.modelProviderOffset ?? 0, controls.providers.length - providerRoom));
    if ((opts.modelProviderIndex ?? -1) >= 0) providerStart = Math.max(0, Math.min(opts.modelProviderIndex! - Math.floor(providerRoom / 2), controls.providers.length - providerRoom));
    if (controls.providers.length > providerRoom) lines[3] = row(t.bold(t.silver("Provider"))
      + t.muted(` · ${providerStart + 1}–${providerStart + providerRoom} / ${controls.providers.length}`));
    for (const [offset, provider] of controls.providers.slice(providerStart, providerStart + providerRoom).entries()) {
      const index = providerStart + offset;
      const label = fitLine(`  ${oneLine(provider.label)}`, width);
      const hovered = opts.modelHover?.row === lines.length;
      hits.push({ row: lines.length, start: 2, end: width + 1, option: provider.option, provider: index });
      lines.push(row(hovered ? reviewButton(padLine(label, width), false, true)
        : opts.modelProviderIndex === index ? t.selected(padLine(label, width)) : t.stripe?.(padLine(label, width), index) ?? reviewRow(label, width, index, false, "info")));
    }
    if (!controls.providers.length) lines.push(row(t.muted(tr("Nessun provider collegato", "No connected providers"))));
    lines.push(divider,
      row(t.bold(t.silver(tr("Modelli", "Models")))), divider);
  } else lines.push(row(t.chatText("› /model ")), divider,
    row(t.muted("/ ") + (opts.query ? t.silver(oneLine(opts.query)) : t.muted(tr("Cerca", "Search")))), "");
  layout.headerRows = lines.length;
  page = Math.max(1, Math.min(page, height - lines.length - (controls ? Math.min(8, Math.max(2, Math.floor(height / 3))) : 2)));
  const effortParts = selected && controls ? controls.efforts(selected) : [];
  const effortWidth = effortParts.reduce((sum, level) => sum + (level || "default").length + 3, 0) + 7;
  const beside = controls && width >= Math.max(90, effortWidth + 28);
  start = Math.max(0, Math.min(index - Math.floor(page / 2), opts.options.length - page));
  const effortsRow = (prefix: string): string => {
    const compressed = effortWidth > width - terminalWidth(prefix);
    let text = prefix + (beside ? "Effort " : t.muted(width < 35 ? "E " : "Effort "));
    const focused = Math.max(0, effortParts.indexOf(controls!.effort(selected!)));
    const choices = compressed ? [
      ...(focused > 0 ? [{ level: effortParts[focused - 1]!, label: "‹" }] : []),
      { level: effortParts[focused]!, label: effortParts[focused] || (width < 35 ? "def" : "default") },
      ...(focused < effortParts.length - 1 ? [{ level: effortParts[focused + 1]!, label: "›" }] : []),
    ] : effortParts.map(level => ({ level, label: level || "default" }));
    const active = choices.findIndex(choice => choice.level === controls!.effort(selected!));
    for (const [index, { level, label }] of choices.entries()) {
      const segment = t.effortSegment?.(label, index, active, choices.length)
        ?? (index === active ? t.accent(t.bold(` ${label} ›`)) : t.muted(` ${label} ›`));
      const start = 2 + terminalWidth(text);
      const cells = terminalWidth(segment);
      if (terminalWidth(text) + cells > width) break;
      hits.push({ row: lines.length, start, end: start + cells - 1, effort: level });
      text += segment;
    }
    return text;
  };
  const providerWidth = width >= 50 ? Math.min(24, Math.floor(width * 0.27)) : 0;
  const contextWidth = width >= 75 ? 12 : 0;
  const reasoningWidth = width >= 100 ? 14 : 0;
  const labelWidth = Math.max(1, width - providerWidth - contextWidth - reasoningWidth - 5);
  for (const [offset, option] of opts.options.slice(start, start + page).entries()) {
    const active = start + offset === index;
    const name = `${active ? "›" : " "}${current(option) ? "●" : " "} `
      + padLine(oneLine(option.label), labelWidth);
    const text = name
      + (contextWidth ? padLine(option.modelInfo?.context !== undefined
        ? ` ${(option.modelInfo.context / 1000).toLocaleString("en-US", { maximumFractionDigits: 1 })}k ctx` : " —", contextWidth) : "")
      + (reasoningWidth ? padLine(option.modelInfo?.reasoning === true ? " Reasoning" : "", reasoningWidth) : "")
      + (providerWidth ? "  " + fitLine(oneLine(option.group ?? ""), providerWidth) : "");
    const content = active && beside ? effortsRow(padLine(`${active ? "›" : " "}${current(option) ? "●" : " "} ${oneLine(option.label)}`,
      Math.max(20, width - effortWidth))) : text;
    hits.push({ row: lines.length, start: 2, end: width + 1, index: start + offset });
    const fill = active && (opts.modelProviderIndex ?? -1) < 0
      ? "\x1b[48;2;255;255;255m\x1b[38;2;0;0;0m\x1b[1m"
      : `\x1b[48;2;${(start + offset) % 2 ? "32;37;46" : "23;28;36"}m\x1b[38;2;125;133;145m\x1b[22m`;
    const painted = padLine(content, width).replace(/\x1b\[0m/g, "\x1b[0m" + fill);
    const themed = active && (opts.modelProviderIndex ?? -1) < 0 ? t.selected(padLine(content, width)) : t.stripe?.(padLine(content, width), start + offset);
    lines.push(row(themed ?? (fill + painted + "\x1b[0m")));
  }
  if (!opts.options.length) lines.push(row(t.muted(tr(" Nessun risultato. Modifica la ricerca.", " No results. Change your search."))));
  while (lines.length < page + layout.headerRows) lines.push("");
  if (controls && !beside && selected && height - lines.length > 2) lines.push(row(effortsRow("")));
  lines.push(row(t.muted(`${opts.options.length ? index + 1 : 0} / ${opts.options.length}`
    + (opts.totalCount !== undefined && opts.totalCount !== opts.options.length ? ` · ${opts.totalCount} ${tr("totali", "total")}` : ""))));
  if (selected && height >= 12) {
    lines.push(divider, row(t.bold(t.silver(oneLine(selected.label)))
      + (current(selected) ? t.muted(" · " + tr("Attuale", "Current")) : "")));
    const info = selected.modelInfo;
    if (info && width >= 45 && height - lines.length >= 5) {
      const cell = Math.floor(width / 3);
      const price = (value: number | undefined) => value === undefined ? "—" : `$${value.toLocaleString("en-US", { maximumFractionDigits: 4 })} / 1M`;
      lines.push(row(t.muted(padLine("Input", cell) + padLine(tr("Input cache", "Cached input"), cell) + "Output")),
        row(t.bold(padLine(price(info.cost["input"]), cell) + padLine(price(info.cost["cache_read"]), cell) + price(info.cost["output"]))),
        row(t.dim(tr("Listino API · non il costo dell’abbonamento", "API list price · not subscription charges"))));
    }
    const detailSpace = Math.max(0, height - lines.length - 2);
    lines.push(...wrapText(selected.detail, width, true).slice(0, detailSpace).map(text => row(t.muted(text))));
  }
  const footer = controls ? row(t.muted(width < 36 ? tr("Tab · ↑↓ · Invio · Esc", "Tab · ↑↓ · Enter · Esc")
    : width < 75 ? tr("Tab sezione · ↑↓ · Invio · Esc", "Tab section · ↑↓ · Enter · Esc")
    : controls.connect ? tr("Tab sezione · ↑↓ scegli · ←→ effort · Invio apri · Ctrl+P collega · Esc", "Tab section · ↑↓ select · ←→ effort · Enter open · Ctrl+P connect · Esc")
    : tr("Tab sezione · ↑↓ provider e modelli · ←→ effort · Invio apri · Esc", "Tab section · ↑↓ providers and models · ←→ effort · Enter open · Esc"))) : row(t.muted(width >= 55
    ? tr("↑↓ scegli · Invio conferma · Tab dettagli · Esc annulla", "↑↓ select · Enter confirm · Tab details · Esc cancel")
    : tr("↑↓ · Invio · Tab · Esc", "↑↓ · Enter · Tab · Esc")));
  const body = lines.slice(0, height - 1);
  while (body.length < height - 1) body.push("");
  for (let i = hits.length - 1; i >= 0; i--) if (hits[i]!.row >= height - 1) hits.splice(i, 1);
  return [...body, footer];
}
