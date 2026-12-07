import type { BgTask } from "../core/background.js";
import type { TuiTheme } from "./branding.js";
import { oneLine, fitLine, plainText } from "./terminal-text.js";
import { wrapStyledLine } from "./sidebar-layout.js";
import { tr } from "./i18n.js";

export function backgroundNoticeText(task: Readonly<BgTask>): string {
  const title = oneLine(task.description || task.command).slice(0, 200);
  if (task.terminationReason === "timeout") return tr('Il comando in background "{title}" è stato fermato per aver raggiunto il limite di tempo ({minutes} min).',
    'Background command "{title}" was stopped after reaching its background time limit ({minutes} min).', { title, minutes: (task.backgroundTimeoutMs ?? 0) / 60000 });
  if (task.status === "done") return tr('Il comando in background "{title}" è completato (codice di uscita {code}).',
    'Background command "{title}" completed (exit code {code}).', { title, code: task.exitCode ?? 0 });
  if (task.status === "failed") return tr('Il comando in background "{title}" è fallito{code}.',
    'Background command "{title}" failed{code}.', { title, code: task.exitCode !== undefined ? ` (${tr("uscita", "exit code")} ${task.exitCode})` : "" });
  return task.terminationReason === "user" ? tr('Il comando in background "{title}" è stato interrotto su richiesta dell’utente.',
    'Background command "{title}" was stopped by the user.', { title }) : tr('Il comando in background "{title}" è stato interrotto.',
    'Background command "{title}" was interrupted.', { title });
}
export function backgroundNotice(task: Readonly<BgTask>, theme: TuiTheme, columns: number): readonly string[] {
  const dot = task.status === "done" ? "\x1b[38;2;75;155;245m●\x1b[0m" : task.terminationReason === "timeout" || task.status === "killed" ? theme.yellow("●") : theme.red("●");
  const width = Math.max(1, columns - 5), rows = wrapStyledLine(theme.bold(backgroundNoticeText(task)), width);
  const lineCount = task.output.trimEnd() ? plainText(task.output).trimEnd().split("\n").length : 0;
  const metadata = `${task.id} · ` + tr("{count} righe", "{count} lines", {count:lineCount});
  return [...rows.map((row, index) => (index === 0 ? `  ${dot} ` : "    ") + row),
    fitLine("    \x1b]8;;talos-process:" + task.id + "\x1b\\[ " + tr("Apri output", "View output") + " ]\x1b]8;;\x1b\\ · " + metadata, Math.max(1, columns - 1))];
}


export class BackgroundCompletionCards {
  private readonly shown = new Set<string>();
  markShown(task: Readonly<BgTask>): void { this.shown.add(`${task.id}:${task.startedAt}`); }
  present(task:Readonly<BgTask>,theme:TuiTheme,columns:number,write:(text:string)=>void):boolean {
    if (!task.detached || task.status === "running") return false;
    const key = `${task.id}:${task.startedAt}`;
    if (this.shown.has(key)) return true;
    write("\n" + backgroundNotice(task,theme,columns).join("\n") + "\n\n");
    this.shown.add(key);
    return true;
  }
}
