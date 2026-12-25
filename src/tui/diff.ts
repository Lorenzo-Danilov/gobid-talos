import { fitPath } from "./file-label.js";
import { tr } from "./i18n.js";
import type { TuiTheme } from "./branding.js";
import { buttonFace } from "./link-button.js";
import { themeChat } from "./chat-accents.js";
import { codePieces, diffLanguage, paintCode, pairedChanges } from "./diff-code.js";
import { fitLine, padLine, plainText, terminalWidth, wrapText, wrappedLineCount } from "./terminal-text.js";


export interface DiffOptions {
  readonly path?: string;
  readonly verb?: string;
  readonly context?: number;
  readonly columns?: number;
  readonly wrapLines?: boolean;
  readonly maxRows?: number;
  readonly addedOnly?: boolean;
}

export interface RenderedDiff {
  readonly header: string;
  readonly body: string;
  readonly added: number;
  readonly deleted: number;
  readonly hiddenRows?: number;
}

type Op = { readonly kind: "eq" | "add" | "del"; readonly line: string };

function diffLines(oldLines: readonly string[], newLines: readonly string[]): Op[] {
  let prefix = 0;
  while (prefix < oldLines.length && prefix < newLines.length && oldLines[prefix] === newLines[prefix]) prefix++;
  let suffix = 0;
  while (suffix < oldLines.length - prefix && suffix < newLines.length - prefix &&
    oldLines[oldLines.length - suffix - 1] === newLines[newLines.length - suffix - 1]) suffix++;
  const before = oldLines.slice(prefix, oldLines.length - suffix);
  const after = newLines.slice(prefix, newLines.length - suffix);
  return [...oldLines.slice(0, prefix).map(line => ({ kind: "eq" as const, line })),
    ...diffMiddle(before, after),
    ...oldLines.slice(oldLines.length - suffix).map(line => ({ kind: "eq" as const, line }))];
}

function diffMiddle(oldLines: readonly string[], newLines: readonly string[]): Op[] {
  const n = oldLines.length;
  const m = newLines.length;
  if (!n || !m || n * m > 400_000) return [
    ...oldLines.map(line => ({ kind: "del" as const, line })),
    ...newLines.map(line => ({ kind: "add" as const, line })),
  ];
  const lcs: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      lcs[i]![j] = oldLines[i] === newLines[j]
        ? (lcs[i + 1]![j + 1]! + 1)
        : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
    }
  }
  const ops: Op[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (oldLines[i] === newLines[j]) { ops.push({ kind: "eq", line: oldLines[i]! }); i += 1; j += 1; }
    else if (lcs[i + 1]![j]! >= lcs[i]![j + 1]!) { ops.push({ kind: "del", line: oldLines[i]! }); i += 1; }
    else { ops.push({ kind: "add", line: newLines[j]! }); j += 1; }
  }
  while (i < n) { ops.push({ kind: "del", line: oldLines[i]! }); i += 1; }
  while (j < m) { ops.push({ kind: "add", line: newLines[j]! }); j += 1; }
  return ops;
}

export function renderDiffParts(oldText: string, newText: string, theme: TuiTheme, opts: DiffOptions = {}): RenderedDiff | null {
  const context = opts.context ?? 3;
  const cols = Math.max(4, opts.columns ?? 80);
  const oldLines = oldText === "" ? [] : plainText(oldText).replace(/\r?\n$/, "").split(/\r?\n/);
  const newLines = newText === "" ? [] : plainText(newText).replace(/\r?\n$/, "").split(/\r?\n/);
  const ops = diffLines(oldLines, newLines);
  const added = ops.filter((o) => o.kind === "add").length;
  const deleted = ops.filter((o) => o.kind === "del").length;
  if (added === 0 && deleted === 0) return null;

  let oldNo = 0, newNo = 0;
  const rows = ops.map(source => {
    const op = { ...source, line: source.line.replace(/\t/g, "  ") };
    if (op.kind !== "add") oldNo++;
    if (op.kind !== "del") newNo++;
    return { ...op, no: op.kind === "del" ? oldNo : newNo };
  });

  const keep = new Array<boolean>(rows.length).fill(false);
  rows.forEach((r, i) => {
    if (r.kind === "eq") return;
    for (let k = Math.max(0, i - context); k <= Math.min(rows.length - 1, i + context); k += 1) keep[k] = true;
  });

  const numW = Math.max(2, String(Math.max(oldLines.length, newLines.length, 1)).length);
  const verb = opts.verb ?? "modificato";
  const path = plainText(opts.path ?? "file").replace(/[\r\n]/g, " ");
  const bodyWidth = Math.max(1, cols - numW - 6);
  const pad = (s: string): string => padLine(s, cols);
  const counts = opts.addedOnly ? `+${added}` : `+${added} −${deleted}`;
  const displayVerb = terminalWidth(`  ${verb}   ${counts}`) <= cols ? verb : `${verb.slice(0, 3)}.`;
  const chip = theme.bold("x") !== "x";
  const fixedHeader = ` ● ${chip ? "[ " + displayVerb + " ]" : displayVerb}    ${counts}`;
  const pathWidth = Math.max(0, cols - terminalWidth(fixedHeader));
  const displayPath = fitPath(path, pathWidth);
  const header = fitLine(" " + (chip ? theme.green("● ") + (theme.diffVerb ?? theme.button ?? buttonFace)(displayVerb) : theme.green("● " + displayVerb))
    + (displayPath ? " " + theme.bold(theme.silver(displayPath)) : "") + theme.dim(`   ${counts}`), cols);
  const out: string[] = [];
  const chat = themeChat(theme);
  const language = chat ? diffLanguage(path) : undefined;
  const changes = chat ? pairedChanges(rows) : undefined;
  const maxRows = opts.maxRows === undefined ? Infinity : Math.max(0, Math.floor(opts.maxRows));
  const markChange = (value: string, kind: "add" | "del"): string => chat!.diffMark(kind, value);
  let hiddenRows = 0;
  let gap = 0;
  rows.forEach((r, i) => {
    if (!keep[i]) { gap += 1; return; }
    if (gap > 0) {
      if (out.length < maxRows) out.push(theme.diffBorder(fitLine(`  ${" ".repeat(numW)}  ⋯ ${gap === 1 ? tr("1 riga invariata", "1 unchanged line") : tr("{count} righe invariate", "{count} unchanged lines", { count: gap })}`, cols)));
      else hiddenRows++;
      gap = 0;
    }
    const numStr = String(r.no).padStart(numW);
    const text = r.line;
    const remaining = Math.max(0, maxRows - out.length);
    const lines = remaining === 0 ? [] : opts.wrapLines ? wrapText(text, bodyWidth, false, remaining) : [fitLine(text, bodyWidth)];
    if (Number.isFinite(maxRows) && (remaining === 0 || lines.length === remaining)) {
      hiddenRows += (opts.wrapLines ? wrappedLineCount(text, bodyWidth) : 1) - lines.length;
    }
    const pieces = chat && r.kind !== "eq" && lines.length ? codePieces(text, language) : undefined;
    let offset = 0;
    lines.forEach((shown, part) => {
      const number = part ? " ".repeat(numW) : numStr;
      const plain = plainText(shown);
      const cut = !text.startsWith(plain, offset);
      const end = offset + plain.length - (cut ? 1 : 0);
      const line = pieces && r.kind !== "eq"
        ? paintCode(pieces, { start: offset, end }, (kind, value) => kind === "text" || !theme.codeToken ? theme.silver(value) : theme.codeToken(kind, value),
          changes?.get(i), value => markChange(value, r.kind === "add" ? "add" : "del")) + (cut ? "…" : "")
        : shown;
      offset = end;
      if (r.kind === "add") out.push(theme.diffAdded(pad(` │ ${number} + ${line}`)));
      else if (r.kind === "del") out.push(theme.diffRemoved(pad(` │ ${number} - ${line}`)));
      else out.push(theme.diffContext(pad(` │ ${number}   ${line}`)));
    });
  });
  return { header, body: out.join("\n") + "\n", added, deleted, ...(opts.maxRows === undefined ? {} : { hiddenRows }) };
}

export function renderDiff(oldText: string, newText: string, theme: TuiTheme, opts: DiffOptions = {}): string {
  const rendered = renderDiffParts(oldText, newText, theme, opts);
  return rendered ? `\n${rendered.header}\n${rendered.body}` : "";
}
