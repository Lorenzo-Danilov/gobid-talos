import type { TerminalScreen, ScreenKey } from "./terminal-screen.js";
import type { TuiTheme } from "./branding.js";
import { fitLine, oneLine, wrapText, terminalWidth } from "./terminal-text.js";
import { tr } from "./i18n.js";
import { renderActivityCard, type ActivityTask } from "./activity-card.js";

export interface ActivityGroup { readonly key?: string; readonly slug?: string; readonly after?: string; readonly title: string; readonly tasks: readonly ActivityTask[] }
const groupToken = (group: ActivityGroup, index: number) => encodeURIComponent(group.key ?? group.slug ?? String(index));
interface ActivityRegion { readonly key: string; readonly start: number; readonly end: number }
export function activityRows(groups: readonly ActivityGroup[], width: number, t: TuiTheme, options: {
  hovered?: string; selected?: string; expanded?: string; regions?: ActivityRegion[]; openGroups?: ReadonlySet<string>;
  fill?: string;
} = {}): readonly string[] {
  const compact = !options.regions;
  const tasks = groups.flatMap(group => group.tasks);
  const done = tasks.filter(task => task.status === "completed").length;
  const running = tasks.filter(task => task.status === "running").length;
  const w = Math.max(1, width), cells = Math.min(20, Math.max(4, w - 12));
  const filled = tasks.length ? Math.round(done / tasks.length * cells) : 0;
  const rows = [t.bold(t.silver(tr("ATTIVITÀ", "ACTIVITIES"))) + t.accent(`  ${done}/${tasks.length}`),
    t.accent("━".repeat(filled)) + t.dark("━".repeat(cells - filled)) + t.muted(`  ${tasks.length ? Math.round(done / tasks.length * 100) : 0}%`)];
  if (!compact) rows.push(t.muted(tr("{running} in corso · {pending} da fare", "{running} running · {pending} to do", { running, pending: tasks.filter(task => task.status === "pending").length })));
  if (!tasks.length) return [...rows, "", t.muted(tr("Nessuna attività pianificata", "No planned activities"))];
  let index = 0;
  for (const [groupIndex, group] of groups.entries()) {
    const token = groupToken(group, groupIndex), groupKey = `group:${token}`;
    const open = options.openGroups?.has(token) ?? groups.length === 1;
    const groupDone = group.tasks.filter(task => task.status === "completed").length;
    const runningIndex = group.tasks.findIndex(task => task.status === "running");
    const phase = runningIndex >= 0 ? runningIndex : group.tasks.findIndex(task => task.status === "pending");
    const groupFill = group.tasks.length ? Math.round(groupDone / group.tasks.length * Math.min(12, cells)) : 0;
    const groupBar = t.accent("━".repeat(groupFill)) + t.dark("━".repeat(Math.min(12, cells) - groupFill));
    const heading = compact ? (groups.length > 1 ? `${open ? "▾" : "▸"} ` : "") + oneLine(group.title)
      : `${open ? "▾" : "▸"} ${tr("Lista", "List")} ${groupIndex + 1} · ${oneLine(group.title)}`;
    rows.push("");
    const start = rows.length;
    const marker = /^[▸▾] /.test(heading) ? 2 : 0;
    const lines = wrapText(heading.slice(marker), w - marker, true).map((line, i) => (i ? " ".repeat(marker) : heading.slice(0, marker)) + line);
    for (const [i, line] of lines.entries()) {
      const text = options.hovered === groupKey ? t.selected(line + " ".repeat(Math.max(0, w - terminalWidth(line)))) : t.bold(t.silver(line));
      rows.push(!i && !options.regions ? `\x1b]8;;talos-tasks:open:${encodeURIComponent(groupKey)}\x1b\\${text}\x1b]8;;\x1b\\` : text);
    }
    if (compact) {
      if (groups.length > 1) rows.push(t.muted(`${groupDone}/${group.tasks.length}`));
      options.regions?.push({ key: groupKey, start, end: rows.length });
      if (!open) continue;
      rows.push("");
      for (const task of group.tasks) rows.push(...renderActivityCard(task, w, { key: `${token}:${task.id}`, index: index++, compact: true, inverted: Boolean(options.fill) }));
      continue;
    }
    rows.push(groupBar + t.muted(`  ${groupDone}/${group.tasks.length}`));
    const phaseText = phase >= 0 ? tr("Fase {phase}/{total} · {title}", "Phase {phase}/{total} · {title}",
      { phase: phase + 1, total: group.tasks.length, title: oneLine(group.tasks[phase]!.title) })
      : groupDone === group.tasks.length ? tr("Tutte le fasi completate", "All phases complete") : tr("Fasi da verificare", "Phases need attention");
    rows.push(...wrapText(phaseText, w, true).slice(0, 2).map(runningIndex >= 0 ? t.accent : t.muted));
    if (group.after) rows.push(t.muted(fitLine(tr("Dopo: {group}", "After: {group}", { group: group.after }), w)));
    options.regions?.push({ key: groupKey, start, end: rows.length });
    if (!open) { rows.push(t.dark("─".repeat(w))); continue; }
    rows.push("");
    for (const task of group.tasks) {
      const key = `${token}:${task.id}`;
      const start = rows.length;
      rows.push(...renderActivityCard(task, w, { key, index: index++, hovered: options.hovered === key,
        selected: options.selected === key, expanded: options.expanded === key, inverted: Boolean(options.fill) }));
      options.regions?.push({ key, start, end: rows.length });
      rows.push("");
    }
  }
  const fill = options.fill;
  return rows.map(row => {
    const fitted = fitLine(row, w);
    return fill ? fill + fitted.replace(/\x1b\[0m/g, "\x1b[0m" + fill) + " ".repeat(Math.max(0, w - terminalWidth(fitted))) + "\x1b[0m" : fitted;
  });
}
export class ActivityScreen implements TerminalScreen {
  private offset = 0;
  private max = 0;
  private selected?: string;
  private hovered?: string;
  private expanded?: string;
  private openGroups?: Set<string>;
  private followSelection = false;
  private regions: ActivityRegion[] = [];
  private inset = 2;
  private width = 0;
  constructor(private readonly groups: () => readonly ActivityGroup[], private readonly theme: () => TuiTheme, selected?: string) {
    this.selected = selected; this.followSelection = !!selected;
    if (selected) this.openGroups = new Set([selected.startsWith("group:") ? selected.slice(6) : selected.split(":")[0]!]);
  }
  private toggle(key: string): void {
    if (key.startsWith("group:")) {
      const token = key.slice(6);
      const groups = this.groups();
      this.openGroups ??= new Set(groups.length === 1 ? [groupToken(groups[0]!, 0)] : []);
      if (this.openGroups.has(token)) this.openGroups.delete(token); else this.openGroups.add(token);
      this.followSelection = true;
    } else this.expanded = this.expanded === key ? undefined : key;
  }
  pointer(x: number, y: number, press: boolean): boolean {
    const key = x > this.inset && x <= this.inset + this.width
      ? this.regions.find(region => y >= region.start && y < region.end)?.key : undefined;
    const changed = this.hovered !== key;
    this.hovered = key;
    if (press && key) { this.selected = key; this.toggle(key); return true; }
    return changed;
  }
  key(text: string, key: ScreenKey): "close" | void {
    if (key.name === "escape" || text === "q" || key.ctrl && key.name === "g") return "close";
    const keys = this.regions.map(region => region.key);
    if (key.name === "up" || key.name === "down") {
      const index = keys.indexOf(this.selected ?? "");
      this.selected = keys[Math.max(0, Math.min(keys.length - 1, index + (key.name === "up" ? -1 : 1)))];
      this.followSelection = true;
    }
    if (key.name === "return" || key.name === "enter") { this.selected ??= keys[0]; if (this.selected) this.toggle(this.selected); }
    if (key.name === "pageup") this.scroll(-10);
    if (key.name === "pagedown") this.scroll(10);
    if (key.name === "home") this.offset = 0;
    if (key.name === "end") this.offset = this.max;
  }
  scroll(delta: number): void { this.offset = Math.max(0, Math.min(this.max, this.offset + delta)); }
  render(width: number, height: number): readonly string[] {
    const t = this.theme();
    const w = Math.max(1, Math.min(110, width - 4)), h = Math.max(0, height - 4);
    this.inset = Math.max(1, Math.floor((width - w) / 2)); this.width = w;
    const regions: ActivityRegion[] = [];
    const rows = activityRows(this.groups(), w, t, { regions, hovered: this.hovered, selected: this.selected, expanded: this.expanded, openGroups: this.openGroups });
    this.max = Math.max(0, rows.length - h); this.offset = Math.min(this.offset, this.max);
    if (this.followSelection) {
      const target = regions.find(region => region.key === this.selected);
      if (target && target.end > this.offset + h) this.offset = Math.min(this.max, Math.max(0, target.end - h));
      else if (target && target.start < this.offset) this.offset = target.start;
      this.followSelection = false;
    }
    this.regions = regions.map(region => ({ ...region, start: region.start - this.offset + 2, end: region.end - this.offset + 2 }));
    const pad = " ".repeat(this.inset);
    return ["", ...Array.from({ length: h }, (_, i) => pad + (rows[this.offset + i] ?? "")), "",
      pad + t.muted(fitLine(tr("↑↓ seleziona · Invio / click dettagli · Ctrl+G / Esc chiudi", "↑↓ select · Enter / click details · Ctrl+G / Esc close"), w)), ""].slice(0, height);
  }
}
