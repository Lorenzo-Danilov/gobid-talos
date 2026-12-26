import type { FinishedTurn } from "./away-recap.js";
import type { TuiTheme } from "./branding.js";
import { tr } from "./i18n.js";
import { copyCodeHref } from "./code-copy.js";
import { messageTime } from "./ui-preferences.js";
import { fitLine, hyperlink, terminalWidth } from "./terminal-text.js";

export const REVIEW_CHANGES_HREF = "talos-review:changes";

export function duration(milliseconds: number): string {
  const seconds = Math.max(0, Math.round(milliseconds / 1000));
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

const QUIET_TURN_MS = 10_000;

export class TurnSummary {
  private readonly files = new Set<string>();
  private added = 0;
  private deleted = 0;
  private commands = 0;
  private startedAt?: number;
  private response = "";

  constructor(private readonly now: () => number = Date.now) {}

  start(): void { this.startedAt ??= this.now(); }

  change(path: string, added: number, deleted: number): void {
    this.files.add(path);
    this.added += added;
    this.deleted += deleted;
  }

  command(): void { this.commands++; }

  answer(text: string): void { this.response = text; }

  private withCopy(row: string, theme: TuiTheme, width: number): string {
    const label = "[ " + tr("copia risposta", "copy answer") + " ]";
    return this.response && terminalWidth(row) + 2 + terminalWidth(label) <= width
      ? row + "  " + hyperlink(copyCodeHref(this.response), theme.accent(label)) : fitLine(row, width);
  }

  finished(failed: boolean): FinishedTurn { return { files: [...this.files], commands: this.commands, answer: this.response, failed }; }

  reset(): void {
    this.files.clear();
    this.added = this.deleted = this.commands = 0;
    this.startedAt = undefined;
    this.response = "";
  }

  render(theme: TuiTheme, width: number): string {
    const elapsed = this.startedAt === undefined ? 0 : this.now() - this.startedAt;
    const ended = messageTime(this.now());
    const commands = !this.commands ? "" : this.commands === 1 ? tr("1 comando", "1 command") : tr("{count} comandi", "{count} commands", { count: this.commands });
    if (!this.files.size) {
      if (!this.commands && elapsed < QUIET_TURN_MS) return "";
      const outcome = elapsed >= 1000 ? tr("Finito in {time}", "Done in {time}", { time: duration(elapsed) }) : tr("Finito", "Done");
      return this.withCopy(" " + theme.green("✓ ") + theme.muted(outcome + (commands ? " · " + commands : "") + (ended ? " · " + ended : "")), theme, width);
    }
    const files = this.files.size === 1 ? tr("1 file modificato", "1 file changed")
      : tr("{count} file modificati", "{count} files changed", { count: this.files.size });
    const details = [
      ...(commands ? [commands] : []),
      ...(this.startedAt === undefined ? [] : [duration(elapsed)]),
      ...(ended ? [ended] : []),
    ];
    return this.withCopy(" " + theme.green("✓ ") + theme.bold(theme.silver(files)) + "  " + theme.green(`+${this.added}`) + " " + theme.red(`−${this.deleted}`)
      + theme.muted(details.map(detail => " · " + detail).join("")) + "  "
      + hyperlink(REVIEW_CHANGES_HREF, theme.accent("[ " + tr("Rivedi", "Review") + " ]")), theme, width);
  }
}
