import type { SelectorRenderOptions } from "./selector.js";
import { isCurrent, optionDetailLines } from "./selector.js";
import { settingSegments } from "./setting-segments.js";
import { fitLine, oneLine, terminalWidth } from "./terminal-text.js";
import { tr } from "./i18n.js";
import { panelTitle, plainAction } from "./panel-titles.js";
import { themePanel, clipSpans, fitKeyHints, paintSpans, spanWidth, spread, toneColor, type Span } from "./panel-kit.js";
import { bgRgb } from "./rgb.js";

export function compactLabelWidth(width: number, longest: number, ratio = 0.48): number {
  const content = Math.max(1, width - 4);
  return width < 38 ? content : Math.min(longest, Math.max(10, Math.floor(content * Math.max(0.3, Math.min(0.9, ratio)))));
}

export function renderCompactPanel<T>(opts: SelectorRenderOptions<T>, width: number): string[] {
  const p = themePanel(opts.theme);
  const row = (spans: readonly Span[], fill = p.base): string => " " + paintSpans(spans, width, fill, p.text);
  const page = Math.max(1, opts.pageSize);
  const options = opts.options;
  const index = Math.max(0, Math.min(opts.index, options.length - 1));
  const selected = options[index];
  const title: Span[] = [{ text: " ◆ ", fg: p.accent }, { text: fitLine(panelTitle(opts.title).title, Math.max(4, Math.floor(width * (opts.query === undefined ? 0.9 : 0.45)))), bold: true }];
  const searchRoom = Math.max(0, width - spanWidth(title) - 4);
  const query = Array.from(oneLine(opts.query ?? ""));
  while (query.length && terminalWidth(query.join("")) > searchRoom - 5) query.shift();
  const search: Span[] = opts.query === undefined || searchRoom < 8 ? [] : opts.query
    ? [{ text: " ⌕ ", fg: p.accent, bg: p.chip }, { text: query.join(""), bg: p.chip }, { text: "▏ ", fg: p.accent, bg: p.chip }]
    : [{ text: " ⌕ ", fg: p.muted, bg: p.chip }, { text: fitLine(tr("Cerca", "Search"), searchRoom - 5) + " ", fg: p.faint, bg: p.chip }];
  const lines = [row(spread(title, [...search, { text: " " }], width), p.header)];
  let range: string;
  if (opts.details && selected) {
    const all = optionDetailLines(opts, selected, width - 4);
    const offset = Math.max(0, Math.min(opts.detailOffset ?? 0, all.length - page));
    for (const [i, text] of all.slice(offset, offset + page).entries()) lines.push(row([{ text: "  " }, { text, bold: offset + i === 0, fg: p.text }], p.card));
    range = `${offset + 1}–${Math.min(all.length, offset + page)}/${all.length}`;
  } else {
    const start = Math.max(0, Math.min(index - Math.floor(page / 2), options.length - page));
    const visible = options.slice(start, start + page);
    const longest = Math.max(0, ...options.map(option => terminalWidth(oneLine(plainAction(option.label)))));
    const labelWidth = compactLabelWidth(width, longest, opts.labelRatio);
    const detailWidth = Math.max(0, width - 4 - labelWidth - 2);
    for (const [offset, option] of visible.entries()) {
      const active = start + offset === index, current = isCurrent(option, opts.current, opts.currentKey);
      const fill = active ? p.focus : p.base;
      const label = clipSpans([{ text: oneLine(plainAction(option.label)), fg: toneColor(option.tone, p) ?? (opts.accentRows && (active || !p.neutral) ? p.accent : p.text), bold: active }], labelWidth);
      const prefix: Span[] = [{ text: active ? "›" : " ", fg: p.accent, bold: true }, { text: current ? "●" : " ", fg: p.accent }, { text: " " },
        ...label, { text: " ".repeat(Math.max(0, labelWidth - spanWidth(label))) + "  " }];
      const values = opts.rowControls?.values(option) ?? [];
      if (active && values.length) {
        const prefixWidth = spanWidth(prefix);
        const segments = settingSegments(values, opts.rowControls!.current(option), Math.max(1, width - prefixWidth), opts.theme, opts.rowControls!.label);
        lines.push(" " + paintSpans(prefix, prefixWidth, fill, p.text) + segments.text + "\x1b[0m" + bgRgb(fill)
          + " ".repeat(Math.max(0, width - prefixWidth - terminalWidth(segments.text))) + "\x1b[0m");
        continue;
      }
      const controls = opts.rowControls;
      const description = values.length && controls ? `${controls.label?.(controls.current(option)) ?? (controls.current(option) || "default")} · ${option.detail}` : option.detail;
      const detail: Span[] = detailWidth > 2 && (!opts.selectedDetailsOnly || active) ? [{ text: fitLine(oneLine(description), detailWidth), fg: active ? p.text : p.muted }] : [];
      lines.push(row([...prefix, ...detail], fill));
    }
    if (!visible.length) lines.push(row([{ text: "   " + tr("Nessun risultato. Modifica la ricerca.", "No results. Change your search."), fg: p.muted }]));
    range = options.length ? `${start + 1}–${start + visible.length}/${options.length}` : "0";
    if (opts.totalCount !== undefined && opts.totalCount !== options.length) range += ` ${tr("di", "of")} ${opts.totalCount}`;
    if (opts.hint || (selected && (selected.group || selected.hint))) {
      const meta = [opts.hint, selected?.group, selected?.hint ? `${selected.label} ${selected.hint}` : ""].filter(Boolean).join(" · ");
      lines.push(row([{ text: "   " + oneLine(meta), fg: p.muted }]));
    }
  }
  const pairs: (readonly [string, string])[] = opts.details
    ? [["↑↓", tr("scorri", "scroll")], ["Tab", tr("elenco", "list")], [tr("Invio", "Enter"), tr("apri", "open")], ["Esc", tr("indietro", "back")]]
    : [["↑↓", opts.mouse !== false ? tr("scegli o clic", "select or click") : tr("scegli", "select")], [tr("Invio", "Enter"), tr("apri", "open")], ["Tab", tr("dettagli", "details")], ["Esc", tr("indietro", "back")]];
  const right: Span[] = [{ text: range + " ", fg: p.faint }];
  lines.push(row(spread([{ text: " " }, ...fitKeyHints(pairs, p, Math.max(0, width - spanWidth(right) - 2))], right, width)));
  return lines;
}
