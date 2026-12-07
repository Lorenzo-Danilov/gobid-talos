import type { SelectorRenderOptions } from "./selector.js";
import { fitLine, oneLine, padLine, terminalWidth, wrapText } from "./terminal-text.js";
import { tr } from "./i18n.js";

export function settingsDetailLines<T>(opts: SelectorRenderOptions<T>, width: number): string[] {
  const option = opts.options[opts.index];
  return option ? [option.label, option.group ?? "", option.detail].filter(Boolean).flatMap(text => wrapText(text, width, true)) : [];
}

export function renderSettingsPicker<T>(opts: SelectorRenderOptions<T>): string[] {
  const width = Math.max(1, opts.columns - 2);
  const height = Math.max(1, (opts.rows ?? 24) - 1);
  const t = opts.theme;
  const row = (text: string) => " " + fitLine(text, width);
  const title = fitLine(oneLine(opts.title), width);
  const leftBudget = Math.max(0, width - terminalWidth(title) - 2);
  const left = leftBudget >= 8 ? fitLine("/context", leftBudget) : "";
  const heading = t.muted(left) + " ".repeat(Math.max(0, width - terminalWidth(left) - terminalWidth(title))) + t.accent(t.bold(title));
  const lines = [row(heading), row(t.muted("─".repeat(width))), row(t.muted(oneLine(opts.hint ?? ""))), ""];
  const page = Math.max(1, Math.min(opts.pageSize, height - 8));
  const index = Math.max(0, Math.min(opts.index, opts.options.length - 1));
  const start = Math.max(0, Math.min(index - Math.floor(page / 2), opts.options.length - page));
  const selected = opts.options[index];
  if (opts.details) {
    const body = settingsDetailLines(opts, Math.max(1, width - 2));
    const offset = Math.min(opts.detailOffset ?? 0, Math.max(0, body.length - page));
    lines.push(...body.slice(offset, offset + page).map(text => row(t.silver(" " + text))));
  } else {
    const labelWidth = Math.max(1, Math.min(32, Math.floor((width - 4) * 0.4)));
    const detailWidth = Math.max(0, width - labelWidth - 5);
    for (const [offset, option] of opts.options.slice(start, start + page).entries()) {
      const active = start + offset === index;
      const text = `${active ? "›" : " "} ` + padLine(oneLine(option.label), labelWidth)
        + (detailWidth > 5 ? "   " + fitLine(oneLine(option.detail), detailWidth) : "");
      lines.push(row(active ? t.selected(padLine(text, width)) : t.muted(text)));
    }
  }
  while (lines.length < height - 4) lines.push("");
  const shortcut = opts.details ? tr("↑↓ scorri · Tab elenco · Esc indietro", "↑↓ scroll · Tab list · Esc back")
    : tr("↑↓ / click scegli · Invio apri · Tab dettagli · Esc indietro", "↑↓ / click select · Enter open · Tab details · Esc back");
  const navigation = terminalWidth(shortcut) <= width ? shortcut
    : opts.details ? "↑↓ · Tab · Esc" : tr("↑↓ · Invio · Esc", "↑↓ · Enter · Esc");
  lines.push(row(t.muted("─".repeat(width))),
    row(selected ? t.bold(t.silver(fitLine(oneLine(selected.label), width))) : ""),
    row(t.silver(navigation)),
    row(t.muted(`${opts.options.length ? index + 1 : 0} / ${opts.options.length}`)));
  return lines.slice(0, height);
}
