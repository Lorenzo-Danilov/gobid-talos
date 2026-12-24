import type { TuiTheme } from "./branding.js";
import { agentName } from "./agent-label.js";
import { moreLinesLabel } from "./details-label.js";
import { tr } from "./i18n.js";
import type { TeamMessage } from "./team-tool-presentation.js";
import { fitLine, plainText, wrapText } from "./terminal-text.js";

const PREVIEW_ROWS = 4;
const MAX_TEXT_WIDTH = 100;

type MessageTheme = Pick<TuiTheme, "dim" | "dark" | "bold" | "silver" | "accent" | "green" | "red">;

export interface TeamMessageRows {
  readonly heading: string | null;
  readonly visible: readonly string[];
  readonly hidden: readonly string[];
  readonly more: string;
}

function sender(message: TeamMessage, theme: MessageTheme): { readonly heading: string; readonly text: string } {
  const name = theme.bold(theme.silver(agentName(message.from)));
  const outcome = /^(Completato|Fallito): /.exec(message.text);
  if (!outcome) return { heading: theme.accent("←") + " " + name, text: message.text };
  const done = outcome[1] === "Completato";
  return { heading: (done ? theme.green("✓") : theme.red("✗")) + " " + name + theme.dim(" " + (done ? tr("ha finito", "finished") : tr("non è riuscito", "failed"))), text: message.text.slice(outcome[0].length) };
}

export function teamMessageRows(message: TeamMessage, columns: number, theme: MessageTheme): TeamMessageRows {
  const from = message.from ? sender(message, theme) : null, width = Math.max(12, columns - 1);
  const bar = "   " + theme.dark("│") + " ";
  const text = plainText(from?.text ?? message.text).trim().replace(/\n{2,}/g, "\n");
  const rows = wrapText(text, Math.max(8, Math.min(MAX_TEXT_WIDTH, width - 6)), true).map(row => fitLine(bar + theme.silver(row), width));
  const cut = rows.length > PREVIEW_ROWS + 1 ? PREVIEW_ROWS : rows.length;
  return { heading: from && fitLine(" " + from.heading, width), visible: rows.slice(0, cut), hidden: rows.slice(cut), more: theme.dim(fitLine("  " + moreLinesLabel(rows.length - cut), width)) };
}

export interface TeamMessageTarget {
  write(text: string): void;
  logLength(): number;
  fold?(start: number, end: number, summary: string): number;
}

export function writeTeamMessage(target: TeamMessageTarget, message: TeamMessage, columns: number, theme: MessageTheme): void {
  const rows = teamMessageRows(message, columns, theme);
  target.write([...(rows.heading ? ["", rows.heading] : []), ...rows.visible].join("\n") + "\n");
  if (!rows.hidden.length) return;
  const start = target.logLength();
  if (!target.fold) { target.write(rows.more + "\n"); return; }
  target.write(rows.hidden.join("\n") + "\n");
  target.fold(start, target.logLength(), rows.more);
}

export class SeenTeamMessages {
  private readonly seen = new Set<string>();
  private key(message: TeamMessage): string { return message.from + "\u0000" + message.text.trim(); }
  add(message: TeamMessage): void {
    this.seen.add(this.key(message));
    if (this.seen.size > 200) this.seen.delete(this.seen.values().next().value!);
  }
  unseen(messages: readonly TeamMessage[]): readonly TeamMessage[] { return messages.filter(message => !message.from || !this.seen.has(this.key(message))); }
}

export const seenTeamMessages = new SeenTeamMessages();
