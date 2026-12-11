import type { TuiTheme } from "./branding.js";
import { fitLine, oneLine, terminalWidth, wrapText } from "./terminal-text.js";
import { tr } from "./i18n.js";
import type { ActivityGroup } from "./activity-screen.js";
import type { ActivityTask } from "./activity-card.js";

export interface ActivitySidebarOptions {
  readonly fill?: string;
  readonly highlight?: string;
  readonly groupToken: (group: ActivityGroup, index: number) => string;
}
interface SidebarRow { readonly text: string; readonly highlight?: boolean }

const link = (href: string, text: string) => `\x1b]8;;${href}\x1b\\${text}\x1b]8;;\x1b\\`;
const spread = (left: string, right: string, width: number) =>
  left + " ".repeat(Math.max(1, width - terminalWidth(left) - terminalWidth(right))) + right;

function progressBar(done: number, total: number, width: number, t: TuiTheme): string {
  const percent = total ? Math.round(done / total * 100) : 0;
  const label = ` ${percent}%`;
  const cells = Math.max(4, width - label.length);
  const filled = total ? Math.round(done / total * cells) : 0;
  return t.accent("━".repeat(filled)) + t.dark("─".repeat(cells - filled)) + t.muted(label);
}

function taskRows(task: ActivityTask, width: number, t: TuiTheme): SidebarRow[] {
  const running = task.status === "running", done = task.status === "completed", failed = task.status === "failed", suspended = task.status === "suspended";
  const glyph = done ? t.green("✓") : failed ? t.red("✕") : suspended ? t.yellow("‖") : running ? t.accent("●") : t.dark("○");
  const ink = done ? t.muted : failed ? t.red : suspended ? t.yellow : running ? (text: string) => t.bold(t.silver(text)) : t.silver;
  return wrapText(oneLine(task.title), Math.max(1, width - 3), true)
    .map((line, index) => ({ text: (index ? "   " : " " + glyph + " ") + ink(line), highlight: running }));
}

function summary(tasks: readonly ActivityTask[], width: number, t: TuiTheme): SidebarRow[] {
  const running = tasks.filter(task => task.status === "running").length;
  const pending = tasks.filter(task => task.status === "pending").length;
  const failed = tasks.filter(task => task.status === "failed").length;
  const suspended = tasks.filter(task => task.status === "suspended").length;
  const parts = [...tr("{running} in corso · {pending} da fare", "{running} running · {pending} to do", { running, pending })
    .split(" · ").map(text => ({ text, paint: t.muted })),
  ...(failed ? [{ text: tr("{count} con errore", "{count} failed", { count: failed }), paint: t.red }] : []),
  ...(suspended ? [{ text: tr("{count} sospese", "{count} suspended", { count: suspended }), paint: t.yellow }] : [])];
  const lines: { width: number; text: string }[] = [];
  for (const part of parts) {
    const last = lines.at(-1);
    if (last && last.width + 3 + terminalWidth(part.text) <= width) lines[lines.length - 1] = { width: last.width + 3 + terminalWidth(part.text), text: last.text + t.dark(" · ") + part.paint(part.text) };
    else lines.push({ width: terminalWidth(part.text), text: part.paint(part.text) });
  }
  return lines.map(line => ({ text: line.text }));
}

export function activitySidebarRows(groups: readonly ActivityGroup[], width: number, t: TuiTheme, options: ActivitySidebarOptions): readonly string[] {
  const w = Math.max(1, width), inner = Math.max(1, w - 1);
  const tasks = groups.flatMap(group => group.tasks);
  const done = tasks.filter(task => task.status === "completed").length;
  const rows: SidebarRow[] = [
    { text: spread(t.bold(t.silver(tr("Attività", "Activities"))), t.accent(`${done}/${tasks.length}`), inner) },
    { text: progressBar(done, tasks.length, inner, t) },
  ];
  if (!tasks.length) rows.push({ text: "" }, { text: t.muted(tr("Nessuna attività pianificata", "No planned activities")) });
  for (const [groupIndex, group] of groups.entries()) {
    if (!tasks.length) break;
    const token = options.groupToken(group, groupIndex), href = `talos-tasks:open:${encodeURIComponent(`group:${token}`)}`;
    const open = groups.length === 1;
    const groupDone = group.tasks.filter(task => task.status === "completed").length;
    const count = `${groupDone}/${group.tasks.length}`;
    const marker = open ? "" : "▸ ";
    const titleWidth = Math.max(1, inner - marker.length - (open ? 0 : count.length + 1));
    const title = wrapText(oneLine(group.title), titleWidth, true);
    rows.push({ text: "" });
    title.forEach((line, index) => {
      const head = index ? " ".repeat(marker.length) + t.bold(t.silver(line)) : link(href, t.muted(marker) + t.bold(t.silver(line)));
      rows.push({ text: !index && !open ? spread(head, t.muted(count), inner) : head });
    });
    if (!open) { rows.push({ text: " ".repeat(marker.length) + progressBar(groupDone, group.tasks.length, Math.max(4, inner - marker.length), t) }); continue; }
    rows.push(...summary(group.tasks, inner, t), { text: "" });
    for (const task of group.tasks) rows.push(...taskRows(task, inner, t));
  }
  if (tasks.length) rows.push({ text: "" }, { text: t.dark(tr("Ctrl+G vista completa", "Ctrl+G full view")) });
  return rows.map(row => {
    const fitted = fitLine(row.text, w);
    const background = (options.fill ?? "") + (row.highlight && options.highlight ? options.highlight : "");
    return background ? background + fitted.replace(/\x1b\[0m/g, "\x1b[0m" + background) + " ".repeat(Math.max(0, w - terminalWidth(fitted))) + "\x1b[0m" : fitted;
  });
}
