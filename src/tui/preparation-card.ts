import { redactSecrets } from "../core/secrets.js";
import { hideDetailsLabel, showDetailsLabel } from "./details-label.js";
import { fileLabel, fitPath } from "./file-label.js";
import { generationActivity } from "./generation-activity.js";
import type { GenerationProgress, PreparedScript } from "./generation-progress.js";
import { tr } from "./i18n.js";
import type { PreparedFile } from "./program-preparation.js";
import { fitLine, hyperlink, oneLine, plainText, terminalWidth, wrapText } from "./terminal-text.js";

export const LIVE_FILE_HREF = "talos-live-file:toggle";
const MAX_FILES = 4;
const PREVIEW_LINES = 4;
const SCRIPT_LANGUAGE = { command: "command.sh", program: "program.js" } as const;

export interface PreparationView {
  readonly expandedLines?: number;
  readonly expanded?: boolean;
  readonly link?: boolean;
  readonly muted?: (text: string) => string;
  readonly strong?: (text: string) => string;
  readonly code?: (line: string, path: string) => string;
}

interface PreparedItem {
  readonly verb: string;
  readonly name: (active: boolean, width: number) => string;
  readonly total: number;
  readonly rows: (limit: number, width: number) => { readonly rows: readonly { readonly gutter: string; readonly text: string }[]; readonly more: boolean };
  readonly language: string;
}

const cleanLines = (lines: readonly string[]): readonly string[] =>
  redactSecrets(lines.map(line => plainText(line).replace(/\r/g, "").replace(/\t/g, "  ")).join("\n")).split("\n");

function fileItem(file: PreparedFile): PreparedItem {
  const live = file.live, total = live?.total ?? 0;
  return {
    verb: file.operation === "edit" ? tr("Modifica", "Editing") : tr("Scrive", "Writing"), name: (_active, width) => fitPath(oneLine(plainText(fileLabel(file.path))), width), total, language: file.path,
    rows: (limit, width) => {
      if (!live?.lines.length) return { rows: [], more: false };
      const visible = live.lines.slice(-limit), first = total - visible.length + 1, digits = String(total).length;
      return { more: total > PREVIEW_LINES, rows: cleanLines(visible).map((line, index) => {
        const gutter = file.operation === "edit" ? "" : String(first + index).padStart(digits) + "  ";
        return { gutter, text: fitLine(line, Math.max(0, width - gutter.length)) };
      }) };
    },
  };
}

function scriptItem({ kind, live }: PreparedScript): PreparedItem {
  return {
    verb: generationActivity(kind === "command" ? "bash" : "run_program"), total: live?.total ?? 0, language: SCRIPT_LANGUAGE[kind],
    name: (active, width) => fitLine(oneLine(cleanLines([live?.purpose || (active ? "" : live?.lines[0] ?? "")])[0]!), width),
    rows: (limit, width) => {
      const rows = live?.lines.length && width > 1 ? cleanLines(live.lines).flatMap(line => line ? wrapText(line, width, true) : [""]) : [];
      return { more: rows.length > PREVIEW_LINES, rows: rows.slice(-limit).map(text => ({ gutter: "", text })) };
    },
  };
}

export function preparationCard(progress: GenerationProgress | null | undefined, columns: number, view: PreparationView = {}): readonly string[] {
  const files = progress?.active ? progress.files ?? [] : [], scripts = progress?.active ? progress.scripts ?? [] : [];
  if (!files.length && !scripts.length) return [];
  const width = Math.max(1, columns - 1);
  const muted = view.muted ?? (text => text), strong = view.strong ?? (text => text), code = view.code ?? (line => line);
  const script = scripts.at(-1), file = files.findLast(item => item.live?.total) ?? files.at(-1);
  const current = script && (script.live?.latest || !file) ? script : file!;
  const active = current === script ? scriptItem(script!) : fileItem(file!);
  const others = [...scripts.filter(item => item !== current).map(scriptItem), ...files.filter(item => item !== current).map(fileItem)];
  const shown = others.slice(-(MAX_FILES - 1)), extra = others.length - shown.length;
  const heading = (item: PreparedItem): string => {
    const count = item.total ? " · " + (item.total === 1 ? tr("1 riga", "1 line") : tr("{count} righe", "{count} lines", { count: item.total })) : "";
    const name = item.name(item === active, Math.max(1, width - terminalWidth(` ◇  ${item.verb}  ${count}`)));
    return fitLine(muted(` ◇  ${item.verb}${name ? "  " : ""}`) + (name ? strong(name) : "") + muted(count), width);
  };
  const rows = ["", ...(extra > 0 ? [fitLine(muted("    " + tr("+ {count} altri", "+ {count} more", { count: extra })), width)] : []), ...shown.map(heading), heading(active)];
  const limit = view.expanded ? Math.max(PREVIEW_LINES, view.expandedLines ?? PREVIEW_LINES) : PREVIEW_LINES;
  const body = active.rows(limit, width - 4);
  if (!body.rows.length) return rows;
  for (const { gutter, text } of body.rows) if (width - 4 - gutter.length > 0) rows.push(muted(" │  " + gutter) + code(text, active.language));
  if (view.link && (view.expanded || body.more))
    rows.push(muted(" └  ") + hyperlink(LIVE_FILE_HREF, view.expanded ? hideDetailsLabel() : showDetailsLabel()));
  return rows;
}
