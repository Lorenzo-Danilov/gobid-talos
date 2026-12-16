import { fitLine, oneLine, terminalWidth, wrapText } from "./terminal-text.js";
import { tr } from "./i18n.js";
import { bgRgb, type PanelPalette } from "./panel-kit.js";
import { fgRgb, mixRgb } from "./rgb.js";
export interface ActivityTask { readonly id: string; readonly title: string; readonly status: string; readonly notes?: readonly string[] }
const reset = "\x1b[0m";
const inkOpen = (rgb: string) => `\x1b[38;2;${rgb}m`;
const fill = (rgb: string) => `\x1b[48;2;${rgb}m`;

export function renderActivityCard(task: ActivityTask, width: number, options: {
  key: string; index: number; hovered?: boolean; selected?: boolean; expanded?: boolean; compact?: boolean;
  inverted?: boolean; palette?: PanelPalette;
}): readonly string[] {
  const w = Math.max(1, width);
  const active = task.status === "running", done = task.status === "completed", failed = task.status === "failed";
  const white = options.hovered;
  const inv = options.inverted === true;
  const color = inv ? (done ? "22;110;62" : failed ? "176;32;52" : active ? "74;96;0" : "70;78;90")
    : white ? "0;0;0" : done ? "128;178;147" : failed ? "223;128;142" : active ? "211;233;92" : "114;127;145";
  const background = fill(inv ? (white ? "222;226;232" : active || options.selected ? "255;255;255" : options.index % 2 ? "246;247;249" : "240;242;245")
    : white ? "255;255;255" : active || options.selected ? "32;38;47" : options.index % 2 ? "25;30;38" : "21;26;33");
  const foreground = inkOpen(inv ? "0;0;0" : white ? "0;0;0" : active || options.selected ? "233;237;243" : done ? "172;188;181" : "166;176;190");
  const muted = inkOpen(inv ? "70;78;90" : white ? "30;35;42" : "115;129;146");
  const p = options.palette;
  const statusInk = p ? fgRgb(done ? p.success : failed ? p.error : active ? p.accent : p.faint) : inkOpen(color);
  const status = active ? tr("In corso", "Running") : done ? tr("Completata", "Complete") : failed ? tr("Errore", "Failed") : tr("Da fare", "To do");
  const mark = done ? "✓" : failed ? "×" : active ? "›" : "▪";
  const label = oneLine(task.title);
  const bodyW = Math.max(1, w - 5);
  const wrapped = wrapText(label, bodyW, true);
  const face = p ? bgRgb(white ? mixRgb(p.base, p.focus, 0.6) : active || options.selected ? p.focus : options.index % 2 ? p.card : p.base) : background;
  const ink = p ? fgRgb(active || options.selected || white ? p.text : done ? p.muted : p.text) : foreground;
  const soft = p ? fgRgb(p.faint) : muted;
  const rows = wrapped.map((line, index) => (index ? "    " : " " + statusInk + mark + "  ")
    + ink + (active ? "\x1b[1m" : "") + line + "\x1b[22m");
  if (!options.compact) rows.push("    " + soft + oneLine(task.id) + " · " + statusInk + status);
  if (options.expanded && !options.compact) rows.push(...(task.notes?.length ? task.notes : [tr("Nessuna nota aggiuntiva", "No additional notes")])
    .flatMap(note => wrapText(oneLine(note), bodyW, true)).map(line => "    " + soft + line));
  return rows.map(row => face + fitLine(row, w).replace(/\x1b\[0m/g, reset + face)
    + face + " ".repeat(Math.max(0, w - terminalWidth(row))) + reset);
}
