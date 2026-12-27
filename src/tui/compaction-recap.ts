import type { TuiTheme } from "./branding.js";
import { readableSummary, type SummaryHighlight, type SummaryLine } from "./compaction-summary.js";
import { formatTokenCount } from "./cost-tracker.js";
import { moreLinesLabel } from "./details-label.js";
import { writeFolded, type FoldTarget } from "./folded-rows.js";
import { tr } from "./i18n.js";
import { wrapInline } from "./markdown-inline.js";
import { recapBlock, recapRows, recapRule, recapSection } from "./recap-block.js";

export interface CompactedContext { readonly tokensBefore: number; readonly tokensAfter: number; readonly summary?: string }
export interface CompactionRecap { readonly visible: readonly string[]; readonly hidden: readonly string[] }

const LIST_ITEM_LENGTH = 110;
const SINGLE_ITEM_LENGTH = 220;
const PROSE_ROWS = 6;

export function idleCompactionNote(reason: "cache" | "idle"): string {
  return reason === "cache"
    ? tr("contesto compattato durante l'inattività, prima della scadenza prevista della cache", "context compacted while idle, before the expected prompt cache expiry")
    : tr("contesto compattato durante l'inattività", "context compacted while idle");
}

function firstClauses(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const head = text.slice(0, limit), end = Math.max(...["; ", ". ", ": ", ", "].map(mark => head.lastIndexOf(mark)));
  return head.slice(0, end > limit / 3 ? end : Math.max(head.lastIndexOf(" "), limit / 2)) + " …";
}

function highlightRows(part: SummaryHighlight, theme: TuiTheme): readonly string[] {
  const bullet = (theme.markdownBullet ?? theme.accent)("• "), ink = (text: string, limit: number): string => wrapInline(firstClauses(text, limit), Number.MAX_SAFE_INTEGER, theme).join("");
  if (part.items.length === 1 && !part.more) return [ink(part.items[0]!, SINGLE_ITEM_LENGTH)];
  return [...part.items.map(item => bullet + ink(item, LIST_ITEM_LENGTH)),
    ...(part.more ? [theme.muted("• " + (part.more === 1 ? tr("un'altra voce nel testo completo", "1 more in the full text")
      : tr("altre {count} voci nel testo completo", "{count} more in the full text", { count: part.more })))] : [])];
}

function lineRow(line: SummaryLine, theme: TuiTheme): string {
  if (line.nested) return theme.muted("• " + line.text);
  return line.label ? theme.silver(line.label + ":") + theme.muted(" " + line.text) : theme.muted(line.text);
}

export function compactionRecap(context: CompactedContext, note: string, theme: TuiTheme, width: number): CompactionRecap {
  const tokens = theme.muted(tr("{before} → {after} token", "{before} → {after} tokens", { before: formatTokenCount(context.tokensBefore), after: formatTokenCount(context.tokensAfter) }));
  const { highlights, lines } = readableSummary(context.summary ?? ""), full = recapRows(lines.map(line => lineRow(line, theme)), width);
  if (highlights.length) return {
    visible: [...recapBlock(note, [tokens], theme, width), ...highlights.flatMap(part => recapSection(part.label, highlightRows(part, theme), theme, width))],
    hidden: [...recapSection(tr("Testo completo", "Full text"), [], theme, width), ...full],
  };
  const cut = full.length > PROSE_ROWS + 1 ? PROSE_ROWS : full.length;
  return { visible: [...recapBlock(note, [tokens], theme, width), ...full.slice(0, cut)], hidden: full.slice(cut) };
}

export function writeCompactionRecap(target: FoldTarget, context: CompactedContext, note: string, columns: number, theme: TuiTheme): void {
  const recap = compactionRecap(context, note, theme, columns - 1);
  writeFolded(target, ["", ...recap.visible], recap.hidden, theme.dim("   " + moreLinesLabel(recap.hidden.length)));
  target.write(recapRule(theme, columns - 1) + "\n");
}
