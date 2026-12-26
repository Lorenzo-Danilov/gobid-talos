import { withKeys } from "./key-bindings.js";
import type { ToolCallPart } from "../core/types.js";
import { editFragments } from "../tools/builtin.js";
import type { TuiTheme } from "./branding.js";
import { moreLinesLabel } from "./details-label.js";
import { renderDiffParts, type RenderedDiff } from "./diff.js";
import { fileLabel } from "./file-label.js";
import { tr } from "./i18n.js";
import { fitLine, terminalWidth } from "./terminal-text.js";

const MAX_ROWS = 100;
const VISIBLE_ROWS = 4;

export interface FileChangeRows {
  readonly header: string;
  readonly visible: readonly string[];
  readonly hidden: readonly string[];
  readonly summary: string;
}

export function fileChangeDiff(call: Pick<ToolCallPart, "name" | "input">, before: string | null, output: string, theme: TuiTheme, columns: number, brief = false): RenderedDiff | undefined {
  const { input } = call, path = typeof input["path"] === "string" ? input["path"] : undefined;
  const options = { path: path && fileLabel(path), columns: columns - 1, wrapLines: true, maxRows: brief ? VISIBLE_ROWS : MAX_ROWS };
  if (call.name === "write_file" && input["vault_env"] === undefined && /^(?:scritto|accodato):/.test(output)) {
    const append = input["append"] === true, unknown = !append && before === null;
    const verb = append ? tr("aggiunto", "appended") : unknown ? tr("scritto", "written") : before ? tr("modificato", "modified") : tr("creato", "created");
    return renderDiffParts(append ? "" : before ?? "", String(input["content"] ?? ""), theme, { ...options, verb, addedOnly: unknown, fresh: !append && !before }) ?? undefined;
  }
  if (call.name === "write_file" && before && output.startsWith("eliminato:")) return renderDiffParts(before, "", theme, { ...options, verb: tr("file eliminato", "file deleted") }) ?? undefined;
  if (call.name !== "edit_file" || !output.startsWith("modificato:")) return undefined;
  const fragments = editFragments(input);
  return renderDiffParts(fragments.before, fragments.after, theme, { ...options, verb: tr("modificato", "modified"), context: 2 }) ?? undefined;
}

function previewRows(diff: RenderedDiff, theme: TuiTheme, width: number): readonly string[] {
  const rows = diff.body.trimEnd().split("\n"), hidden = Math.max(0, rows.length - MAX_ROWS) + (diff.hiddenRows ?? 0);
  if (!hidden) return rows;
  const hint = withKeys(tr("  … altre {count} righe · Ctrl+O scegli file", "  … {count} more lines · Ctrl+O choose file", { count: hidden }));
  const short = withKeys(tr("  Ctrl+O · +{count} righe", "  Ctrl+O · +{count} lines", { count: hidden }));
  return [...rows.slice(0, MAX_ROWS), theme.dim(fitLine(terminalWidth(hint) <= width ? hint : short, width))];
}

export function fileChangeRows(diff: RenderedDiff, theme: TuiTheme, columns: number): FileChangeRows {
  const width = columns - 1, rows = previewRows(diff, theme, width), header = fitLine(diff.header, width);
  if (rows.length <= VISIBLE_ROWS) return { header, visible: rows, hidden: [], summary: "" };
  const more = Math.max(0, diff.body.trimEnd().split("\n").length - VISIBLE_ROWS) + (diff.hiddenRows ?? 0);
  return { header, visible: rows.slice(0, VISIBLE_ROWS), hidden: rows.slice(VISIBLE_ROWS), summary: theme.dim(fitLine("  " + moreLinesLabel(more), width)) };
}
