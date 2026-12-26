import type { TuiTheme } from "./branding.js";
import { tr } from "./i18n.js";
import { fitLine, plainText } from "./terminal-text.js";
import { duration } from "./turn-summary.js";
import { recapAfterMs } from "./ui-preferences.js";

export interface FinishedTurn { readonly files: readonly string[]; readonly commands: number; readonly answer: string; readonly failed: boolean }
export interface AwayReport { readonly awayMs: number; readonly turns: readonly FinishedTurn[]; readonly questions: number }

const KEPT = 50;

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
  const answer = plainText(turns.findLast(turn => turn.answer.trim())?.answer ?? "").split("\n").map(row => row.replace(/^[\s#>*-]+/, "").trim()).find(Boolean);
  const rows = [theme.accent("• ") + theme.bold(tr("Mentre non c'eri ({time})", "While you were away ({time})", { time: duration(report.awayMs) })) + theme.muted("  " + facts),
    ...(answer ? [theme.muted("  " + tr("Ultima risposta:", "Last answer:") + " ") + answer] : [])];
  return "\n" + rows.map(row => fitLine(" " + row, width)).join("\n") + "\n";
}
