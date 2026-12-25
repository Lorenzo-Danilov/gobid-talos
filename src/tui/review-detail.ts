import { tr } from "./i18n.js";
import type { TuiTheme } from "./branding.js";
import { renderDiff, renderDiffParts } from "./diff.js";
import type { ReviewEntry } from "./review-store.js";
import { padLine, plainText, wrapText } from "./terminal-text.js";
import { commandSource, highlightCommand } from "./command-transcript.js";

export type DetailTab = "output" | "input" | "diff" | "before" | "after";
export const DETAIL_LABELS: Readonly<Record<DetailTab, string>> = {
  output: "Risultato", input: "Parametri", diff: "Confronto", before: "Prima", after: "Dopo",
};
export function detailTabs(entry: ReviewEntry): readonly DetailTab[] {
  return ["output", ...(entry.input ? ["input" as const] : []),
    ...(entry.change ? ["diff" as const, "before" as const, "after" as const] : [])];
}

export function reviewDetailLines(entry: ReviewEntry, tab: DetailTab, width: number, t: TuiTheme): readonly string[] {
  if (tab === "diff") {
    const change = entry.change;
    if (!change) return [t.muted(tr("Nessuna modifica ai file.", "No file changes."))];
    const note = change.scope === "fragment" ? "Frammento" : change.scope === "append" ? "Aggiunta"
      : change.scope === "reported" ? "Frammento segnalato" : "Confronto";
    if (change.before === undefined && change.scope !== "append") {
      return [...wrapText(tr("La versione di prima non è disponibile.", "The previous version is not available."), width).map(t.muted), ...fileLines(change.after, entry.target, width, t)];
    }
    const before = plainText(change.before ?? "");
    const after = plainText(change.after);
    const diff = renderDiff(before, after, t, { columns: width, context: 2, path: entry.target, wrapLines: true, fresh: change.scope === "file" && !before });
    if (!diff) return [t.muted(tr("Nessuna differenza.", "No differences."))];
    const rows = diff.trimEnd().split("\n").slice(1);
    const counts = /\+\d+ −\d+/.exec(plainText(rows[0] ?? ""))?.[0] ?? "";
    return [t.muted(`${note} · ${counts}`), ...rows.slice(1)];
  }
  const version = tab === "before" ? entry.change?.before : tab === "after" ? entry.change?.after : undefined;
  if (version) return fileLines(version, entry.target, width, t);
  let body: string;
  if (tab === "input" && entry.input && entry.tool) {
    const source = commandSource({ name: entry.tool, input: entry.input });
    if (source !== undefined) {
      const args = entry.tool === "execute" && entry.input["mode"] === "call" || entry.tool === "tool_invoke"
        ? entry.input["args"] as Record<string, unknown> : entry.input;
      const settings = Object.fromEntries(Object.entries(args ?? {}).filter(([key]) => !["command", "code"].includes(key)));
      return [...numbered(source, width, t, true),
        ...(Object.keys(settings).length ? ["", t.muted("Parametri"), ...numbered(JSON.stringify(settings, null, 2), width, t)] : [])];
    }
  }
  if (tab === "input") body = JSON.stringify(entry.input ?? {}, null, 2);
  else if (tab === "before") body = entry.change?.before ?? tr("Per questa operazione manca la versione di prima.", "The previous version is missing for this operation.");
  else if (tab === "after") body = entry.change?.after ?? "";
  else body = entry.output ?? (entry.state === "running" ? tr("Ancora in corso: il risultato compare qui appena pronto.", "Still running: the result appears here when ready.")
    : entry.state === "stopped" ? tr("Interrotto prima di dare un risultato.", "Stopped before giving a result.") : tr("Nessun testo prodotto.", "No text produced."));
  return numbered(body || tr("(vuoto)", "(empty)"), width, t);
}

function fileLines(body: string, path: string, width: number, t: TuiTheme): readonly string[] {
  const file = renderDiffParts("", body, t, { columns: width, path, wrapLines: true, fresh: true });
  return file ? file.body.trimEnd().split("\n") : numbered(body, width, t);
}

function numbered(body: string, width: number, t: TuiTheme, code = false): string[] {
  const source = plainText(body).split("\n");
  const gutter = String(source.length).length;
  return source.flatMap((line, index) => wrapText(line, Math.max(2, width - gutter - 3)).map((row, part) =>
    t.dim(padLine(part ? "" : String(index + 1), gutter) + " │ ") + (code ? highlightCommand(row, t) : row)));
}
