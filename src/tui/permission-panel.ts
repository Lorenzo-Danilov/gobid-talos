import {renderHookPermissionPanel} from "./hook-permission-panel.js";
import type {HookPermissionPrompt} from "../core/types.js";
import type { TuiTheme } from "./branding.js";
import { highlightCommand } from "./command-transcript.js";
import { fitLine, padLine, plainText, wrapText } from "./terminal-text.js";
import { tr } from "./i18n.js";

export function renderPermissionPanel(opts: {
  prompt?: HookPermissionPrompt;
  title: string; command: string; options: readonly { label: string; detail: string }[];
  index: number; columns: number; rows: number; theme: TuiTheme; details?: boolean; offset?: number;
}) {
  if(opts.prompt)return renderHookPermissionPanel({...opts,prompt:opts.prompt});
  const t = opts.theme;
  const width = Math.max(4, opts.columns - 2);
  const inner = Math.max(1, width - 4);
  const limit = Math.max(1, opts.rows - 1);
  const paint = (text: string, selected = false) => " " + (selected ? t.selected : t.chatText)(padLine(fitLine(text, width), width));
  const footer = wrapText(opts.details ? tr("↑↓ scorri · Tab scelte · Invio conferma · Esc annulla", "↑↓ scroll · Tab choices · Enter confirm · Esc cancel")
    : tr("↑↓ / click · Invio conferma · Shift+Tab modalità · Esc annulla", "↑↓ / click · Enter confirm · Shift+Tab mode · Esc cancel"), inner, true).slice(0, 2);
  const choices: { text: string; index: number }[] = [];
  opts.options.forEach((option, index) => {
    const prefix = `${index === opts.index ? "›" : " "} ${index + 1}. `;
    const rows = wrapText(plainText(option.label + (option.detail ? " · " + option.detail : "")), Math.max(1, width - prefix.length), true);
    rows.forEach((text, row) => choices.push({ index, text: (row ? " ".repeat(prefix.length) : prefix) + text }));
  });
  const spaced = opts.rows >= 18;
  const lines = [...(spaced ? [paint("")] : []), paint("  " + t.bold(opts.title)), ...(spaced ? [paint("")] : [])];
  const source = wrapText(plainText(opts.command).trim() || tr("Nessun dettaglio", "No details"), Math.max(1, inner - 2), true);
  const capacity = Math.max(1, Math.min(spaced ? 7 : 2, limit - lines.length - footer.length - choices.length - 2));
  const maxOffset = Math.max(0, source.length - capacity);
  const offset = opts.details ? Math.max(0, Math.min(maxOffset, opts.offset ?? 0)) : 0;
  const shown = source.slice(offset, offset + capacity);
  if (!opts.details && maxOffset && capacity === 1) shown[0] = fitLine(shown[0]!, Math.max(1, inner - 10)) + " · Tab";
  else if (!opts.details && maxOffset) shown[shown.length - 1] = fitLine(tr("… {count} altre righe · Tab dettagli", "… {count} more lines · Tab details", { count: maxOffset + 1 }), inner);
  lines.push(...shown.map((text, row) => paint("  " + (row === 0 ? "$ " : "  ") + highlightCommand(text, t))), paint(""));
  const page = Math.max(1, limit - lines.length - footer.length - (spaced ? 1 : 0));
  const focus = Math.max(0, choices.findIndex(row => row.index === opts.index));
  const start = Math.max(0, Math.min(focus, choices.length - page));
  const optionRanges: { start: number; end: number; index: number }[] = [];
  const optionRows: number[] = [];
  choices.slice(start, start + page).forEach(choice => {
    const row = lines.length;
    const previous = optionRanges.at(-1);
    if (previous?.index === choice.index) previous.end = row + 1;
    else { optionRanges.push({ start: row, end: row + 1, index: choice.index }); optionRows[choice.index] = row; }
    lines.push(paint(choice.text, choice.index === opts.index));
  });
  if (spaced) lines.push(paint(""));
  lines.push(...footer.map(text => paint("  " + t.muted(text))));
  return { lines: lines.slice(0, limit), optionRows, optionRanges, maxOffset };
}
