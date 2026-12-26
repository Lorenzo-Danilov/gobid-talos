import type { TuiTheme } from "./branding.js";
import { tr } from "./i18n.js";
import { wrapInline } from "./markdown-inline.js";
import { recapBlock } from "./recap-block.js";
import { plainText } from "./terminal-text.js";
import { recapAfterMs } from "./ui-preferences.js";

export interface FinishedTurn { readonly files: readonly string[]; readonly commands: number; readonly answer: string; readonly failed: boolean }
export interface AwayReport { readonly awayMs: number; readonly turns: readonly FinishedTurn[]; readonly questions: number }

const KEPT = 50;
const BLOCK_MARK = /^(?:(?:#{1,6}|[-*+>]|\d{1,3}[.)])\s+)+/;
const WORDLESS = /^(?:```.*|~~~.*|[\s#>*_|:+=-]*)$/;

export class AwayRecap {
  private turns: readonly { readonly at: number; readonly turn: FinishedTurn }[] = [];
  constructor(private readonly now: () => number = Date.now) {}

  finished(turn: FinishedTurn): void { this.turns = [...this.turns, { at: this.now(), turn }].slice(-KEPT); }

  returned(idleSince: number, leftAt?: number, questions = 0): AwayReport | undefined {
    const since = leftAt ?? idleSince, awayMs = this.now() - since, after = recapAfterMs(), missed = this.turns.filter(entry => entry.at > since);
    const turns = missed.map(entry => entry.turn), unread = leftAt === undefined ? this.now() - (missed.at(-1)?.at ?? this.now()) : awayMs;
    this.turns = [];
    return after && unread >= after && turns.length ? { awayMs, turns, questions } : undefined;
  }
}

function absence(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

function openingText(answer: string): string {
  const rows = plainText(answer).split("\n").map(row => row.trim()), first = rows.findIndex(row => !WORDLESS.test(row));
  if (first < 0) return "";
  const opening = rows[first]!, following = rows.slice(first + 1), end = following.findIndex(row => WORDLESS.test(row) || BLOCK_MARK.test(row));
  return [opening.replace(BLOCK_MARK, ""), ...(opening.startsWith("#") ? [] : following.slice(0, end < 0 ? undefined : end))].join(" ");
}

export function renderAwayReport(report: AwayReport, theme: TuiTheme, width: number): string {
  const { turns, questions } = report, failed = turns.filter(turn => turn.failed).length, done = turns.length - failed;
  const files = new Set(turns.flatMap(turn => turn.files)).size, commands = turns.reduce((sum, turn) => sum + turn.commands, 0);
  const facts = [
    done === 1 ? tr("1 lavoro finito", "1 task finished") : done ? tr("{count} lavori finiti", "{count} tasks finished", { count: done }) : "",
    failed === 1 ? tr("1 interrotto", "1 stopped") : failed ? tr("{count} interrotti", "{count} stopped", { count: failed }) : "",
    files === 1 ? tr("1 file modificato", "1 file changed") : files ? tr("{count} file modificati", "{count} files changed", { count: files }) : "",
    commands === 1 ? tr("1 comando", "1 command") : commands ? tr("{count} comandi", "{count} commands", { count: commands }) : "",
    questions ? tr("una domanda ti aspetta", "a question is waiting for you") : "",
  ].filter(Boolean).join(" · ");
  const answer = openingText(turns.findLast(turn => turn.answer.trim())?.answer ?? "");
  const rows = [
    theme.silver(facts),
    ...(answer ? [theme.muted(tr("Ultima risposta:", "Last answer:") + " ") + wrapInline(answer, Number.MAX_SAFE_INTEGER, theme).join("")] : []),
  ];
  return "\n" + recapBlock(tr("mentre non c'eri ({time})", "while you were away ({time})", { time: absence(report.awayMs) }), rows, theme, width).join("\n") + "\n";
}
