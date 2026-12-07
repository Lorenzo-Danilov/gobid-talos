import type { TuiTheme } from "./branding.js";
import { fitLine, terminalWidth } from "./terminal-text.js";

export function settingSegments(values: readonly string[], current: string, width: number, theme: TuiTheme,
  label: (value: string) => string = value => value || "default"): { text: string; hits: { start: number; end: number; value: string }[] } {
  const focused = Math.max(0, values.indexOf(current));
  const all = values.map(value => ({ value, label: label(value) }));
  const needed = all.reduce((sum, item) => sum + terminalWidth(item.label) + 3, 0);
  const choices = needed <= width ? all : [
    ...(focused > 0 ? [{ value: values[focused - 1]!, label: "‹" }] : []),
    { value: values[focused] ?? current, label: fitLine(label(values[focused] ?? current), Math.max(1, width - 12)) },
    ...(focused < values.length - 1 ? [{ value: values[focused + 1]!, label: "›" }] : []),
  ];
  const active = choices.findIndex(choice => choice.value === current);
  let text = "";
  const hits: { start: number; end: number; value: string }[] = [];
  for (const [index, choice] of choices.entries()) {
    const segment = theme.effortSegment?.(choice.label, index, active, choices.length)
      ?? (index === active ? theme.accent(` ${choice.label} ›`) : theme.muted(` ${choice.label} ›`));
    const start = terminalWidth(text), end = start + terminalWidth(segment);
    if (end > width) break;
    text += segment;
    hits.push({ start, end, value: choice.value });
  }
  return { text, hits };
}
