import type { TuiTheme } from "./branding.js";
import { fitLine } from "./terminal-text.js";

export type UpdateReminderTone = "info" | "success" | "warning";

export interface UpdateReminder {
  readonly tone: UpdateReminderTone;
  readonly title: string;
  readonly message: string;
  readonly hint?: string;
}

export const UPDATE_REMINDER_MS = 15_000;

type ReminderTheme = Pick<TuiTheme, "accent" | "bold" | "green" | "muted" | "yellow">;

export function updateReminderLines(reminder: UpdateReminder, columns: number, theme: ReminderTheme): readonly string[] {
  const width = Math.max(1, columns - 1);
  const glyph = reminder.tone === "success" ? theme.green("✓") : reminder.tone === "warning" ? theme.yellow("!") : theme.accent("↑");
  const head = `  ${glyph} ${theme.bold(reminder.title)}${theme.muted(" · ")}${reminder.message}`;
  return reminder.hint ? [fitLine(head, width), fitLine(`    ${theme.muted(reminder.hint)}`, width)] : [fitLine(head, width)];
}

export class UpdateReminderSlot {
  private current: { readonly reminder: UpdateReminder; readonly until: number } | null = null;

  show(reminder: UpdateReminder, now: number = Date.now(), durationMs: number = UPDATE_REMINDER_MS): void {
    this.current = { reminder, until: now + durationMs };
  }

  visible(now: number, welcome: boolean): UpdateReminder | null {
    if (!this.current) return null;
    if (welcome || now < this.current.until) return this.current.reminder;
    this.current = null;
    return null;
  }

  lines(columns: number, theme: ReminderTheme, now: number, welcome: boolean): readonly string[] {
    const reminder = this.visible(now, welcome);
    return reminder ? updateReminderLines(reminder, columns, theme) : [];
  }
}
