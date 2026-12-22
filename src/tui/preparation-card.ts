import { redactSecrets } from "../core/secrets.js";
import { hideDetailsLabel, showDetailsLabel } from "./details-label.js";
import { fileLabel, fitPath } from "./file-label.js";
import type { GenerationProgress } from "./generation-progress.js";
import { tr } from "./i18n.js";
import { fitLine, hyperlink, oneLine, plainText, terminalWidth } from "./terminal-text.js";

export const LIVE_FILE_HREF = "talos-live-file:toggle";
const MAX_FILES = 4;
const PREVIEW_LINES = 4;

export interface PreparationView {
  readonly expandedLines?: number;
  readonly expanded?: boolean;
  readonly link?: boolean;
  readonly muted?: (text: string) => string;
  readonly strong?: (text: string) => string;
  readonly code?: (line: string, path: string) => string;
}

export function preparationCard(progress: GenerationProgress | null | undefined, columns: number, view: PreparationView = {}): readonly string[] {
  const files = progress?.active ? progress.files : undefined;
  if (!files?.length) return [];
  const width = Math.max(1, columns - 1);
  const muted = view.muted ?? (text => text), strong = view.strong ?? (text => text), code = view.code ?? (line => line);
  const active = files.findLast(file => file.live?.total) ?? files.at(-1)!;
  const others = files.filter(file => file !== active);
  const shown = others.slice(-(MAX_FILES - 1)), extra = others.length - shown.length;
  const heading = (file: typeof active): string => {
    const verb = file.operation === "edit" ? tr("Modifica", "Editing") : tr("Scrive", "Writing");
    const total = file.live?.total ?? 0;
    const count = total ? " · " + (total === 1 ? tr("1 riga", "1 line") : tr("{count} righe", "{count} lines", { count: total })) : "";
    const room = Math.max(1, width - terminalWidth(` ◇  ${verb}  ${count}`));
    return fitLine(muted(` ◇  ${verb}  `) + strong(fitPath(oneLine(plainText(fileLabel(file.path))), room)) + muted(count), width);
  };
  const rows = ["", ...(extra > 0 ? [fitLine(muted("    " + tr("+ {count} altri", "+ {count} more", { count: extra })), width)] : []), ...shown.map(heading), heading(active)];
  const live = active.live;
  if (!live?.lines.length) return rows;
  const limit = view.expanded ? Math.max(PREVIEW_LINES, view.expandedLines ?? PREVIEW_LINES) : PREVIEW_LINES;
  const visible = live.lines.slice(-limit), first = live.total - visible.length + 1;
  const digits = String(live.total).length;
  const safe = redactSecrets(visible.map(line => plainText(line).replace(/\r/g, "").replace(/\t/g, "  ")).join("\n")).split("\n");
  for (const [index, line] of safe.entries()) {
    const number = active.operation === "edit" ? "" : String(first + index).padStart(digits) + "  ";
    const room = width - 4 - number.length;
    if (room > 0) rows.push(muted(" │  " + number) + code(fitLine(line, room), active.path));
  }
  if (view.link && (view.expanded || live.total > PREVIEW_LINES))
    rows.push(muted(" └  ") + hyperlink(LIVE_FILE_HREF, view.expanded ? hideDetailsLabel() : showDetailsLabel()));
  return rows;
}
