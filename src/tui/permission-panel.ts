import {renderHookPermissionPanel} from "./hook-permission-panel.js";
import type {HookPermissionPrompt} from "../core/types.js";
import type { TuiTheme } from "./branding.js";
import { highlightCommand } from "./command-transcript.js";
import { fitLine, padLine, plainText, terminalWidth, wrapText } from "./terminal-text.js";
import { tr } from "./i18n.js";
import { showInvisibles } from "./visible-invisibles.js";
import { removalFolderText } from "./permission-folders.js";
import { themePanel, chipFace, filledRow, ink } from "./panel-kit.js";

export interface PermissionOptionRange { start: number; end: number; index: number; x0?: number; x1?: number }

export function renderPermissionPanel(opts: {
  readonly plainText?: boolean;
  prompt?: HookPermissionPrompt;
  title: string; command: string; options: readonly { label: string; detail: string }[];
  index: number; columns: number; rows: number; theme: TuiTheme; details?: boolean; offset?: number; folders?: readonly string[];
}) {
  if(opts.prompt)return renderHookPermissionPanel({...opts,prompt:opts.prompt});
  const t = opts.theme, p = themePanel(t);
  const width = Math.max(4, opts.columns - 2);
  const inner = Math.max(1, width - 4);
  const limit = Math.max(1, opts.rows - 1);
  const bar = ink(p.warning, "┃");
  const body = (text: string) => " " + bar + filledRow(text, width - 1, p.card, p.text);
  const strip = (text: string) => " " + bar + filledRow(text, width - 1, p.header, p.text);
  const hint = fitLine(t.muted(opts.details
    ? tr("↑↓ scorri · Tab scelte · Invio conferma · Esc rifiuta", "↑↓ scroll · Tab choices · Enter confirm · Esc reject")
    : tr("1-{count} risponde subito · ⇆ scegli · Invio conferma · Esc rifiuta", "1-{count} answers right away · ⇆ select · Enter confirm · Esc reject", { count: opts.options.length })), inner);
  const labels = opts.options.map((option, index) => ` ${index + 1}. ${plainText(option.label)} `);
  const horizontal = labels.reduce((sum, label) => sum + terminalWidth(label) + 1, 1) <= width - 2;
  const spaced = opts.rows >= 18;
  const folder = removalFolderText(opts.folders), folderRows = folder ? wrapText(folder, Math.max(1, inner - 2), true, spaced ? 3 : 1) : [];
  const lines = [
    ...(spaced ? [body("")] : []),
    body(" " + ink(p.warning, "△") + " " + t.bold(tr("Permesso richiesto", "Permission required"))),
    body("   " + opts.title),
    ...folderRows.map(row => body("   " + ink(p.warning, row))),
    ...(spaced ? [body("")] : []),
  ];
  const choiceRows = horizontal ? 1 : labels.length;
  const selectedDetail = opts.options[opts.index]?.detail ? 1 : 0;
  const source = wrapText(showInvisibles(plainText(opts.command)).trim() || tr("Nessun dettaglio", "No details"), Math.max(1, inner - 2), true);
  const reserved = choiceRows + selectedDetail + 3 + (spaced ? 1 : 0);
  const capacity = Math.max(1, Math.min(spaced ? 7 : 2, limit - lines.length - reserved));
  const maxOffset = Math.max(0, source.length - capacity);
  const offset = opts.details ? Math.max(0, Math.min(maxOffset, opts.offset ?? 0)) : 0;
  const shown = source.slice(offset, offset + capacity);
  if (!opts.details && maxOffset && capacity === 1) shown[0] = fitLine(shown[0]!, Math.max(1, inner - 10)) + " · Tab";
  else if (!opts.details && maxOffset) shown[shown.length - 1] = fitLine(tr("… {count} altre righe · Tab dettagli", "… {count} more lines · Tab details", { count: maxOffset + 1 }), inner);
  lines.push(...shown.map((text, row) => body("   " + (opts.plainText ? text : (row === 0 ? "$ " : "  ") + highlightCommand(text, t)))));
  lines.push(body(""));
  const face = (label: string, index: number) => chipFace(label, index === opts.index, p);
  const optionRanges: PermissionOptionRange[] = [];
  const optionRows: number[] = [];
  if (horizontal) {
    const row = lines.length;
    let x = 4, text = " ";
    labels.forEach((label, index) => {
      const size = terminalWidth(plainText(face(label, index)));
      optionRanges.push({ start: row, end: row + 1, index, x0: x, x1: x + size });
      optionRows[index] = row;
      text += face(label, index) + " ";
      x += size + 1;
    });
    lines.push(strip(text));
  } else {
    const focus = Math.max(0, opts.index);
    const page = Math.max(1, limit - lines.length - 1 - selectedDetail);
    const first = Math.max(0, Math.min(focus, labels.length - page));
    labels.slice(first, first + page).forEach((label, offsetIndex) => {
      const index = first + offsetIndex, row = lines.length;
      optionRanges.push({ start: row, end: row + 1, index });
      optionRows[index] = row;
      lines.push(strip(" " + face(fitLine(label, width - 4), index)));
    });
  }
  if (selectedDetail) lines.push(strip("  " + ink(p.text, plainText(opts.options[opts.index]!.detail))));
  lines.push(strip(" " + hint));
  if (spaced) lines.push(strip(""));
  return { lines: lines.slice(0, limit), optionRows, optionRanges, maxOffset };
}
