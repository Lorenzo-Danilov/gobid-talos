import { formatTokenCount } from "./cost-tracker.js";
import { isDone, needsAttention, taskFacts, type ActivityGroup, type ActivityItem, type ActivityTask, type TaskTime } from "./activity-facts.js";
import { tr } from "./i18n.js";
import { spanWidth, spread, type PanelPalette, type Span } from "./panel-kit.js";
import { mixRgb, type Rgb } from "./rgb.js";
import { spinGlyph } from "./task-chapters.js";
import { TASK_STATUS_LABELS, taskCountLabel } from "./task-labels.js";
import { fitLine, oneLine, wrapText } from "./terminal-text.js";
import { duration } from "./turn-summary.js";

export interface PaneRow { readonly spans: readonly Span[]; readonly action?: string; readonly key?: string; readonly fill?: Rgb }

export interface PaneView {
  readonly palette: PanelPalette;
  readonly width: number;
  readonly now: number;
  readonly selected?: string;
  readonly hovered?: string;
  readonly time: (group: ActivityGroup, task: ActivityTask) => TaskTime | undefined;
  readonly reasons?: boolean;
  readonly canJump?: boolean;
  readonly idle?: boolean;
}

export const JUMP_ACTION = "jump";
const BAR_CELLS = 10;
const WIDE_ROW = 46;
const MAX_TITLE_ROWS = 2;
const SPIN_MS = 60;
const MAX_FILES = 12;

export const shownStatus = (status: string, idle?: boolean): string => idle && status === "running" ? "paused" : status;

type Look = { readonly glyph: string; readonly color: Rgb };

export function statusLook(status: string, p: PanelPalette, now = 0, live = false): Look {
  if (status === "completed") return { glyph: "✓", color: p.success };
  if (status === "failed") return { glyph: "✕", color: p.error };
  if (status === "suspended") return { glyph: "‖", color: p.warning };
  if (status === "paused") return { glyph: "◐", color: p.muted };
  if (status === "running") return { glyph: live ? spinGlyph(Math.floor(now / SPIN_MS)) : "◐", color: p.accent };
  return { glyph: "○", color: p.faint };
}

export function statusLabel(status: string): string {
  if (status === "paused") return tr("In pausa", "Paused");
  const label = TASK_STATUS_LABELS[status as keyof typeof TASK_STATUS_LABELS] ?? status;
  return label.charAt(0).toUpperCase() + label.slice(1);
}

function clamped(text: string, width: number, rows = Infinity): readonly string[] {
  const lines = wrapText(text, Math.max(2, width), true);
  if (lines.length <= rows) return lines;
  return [...lines.slice(0, rows - 1), fitLine(lines.slice(rows - 1).join(" "), width).replace(/\x1b\[0m.*$/s, "")];
}

export function progressSpans(tasks: readonly ActivityTask[], cells: number, p: PanelPalette): readonly Span[] {
  const total = tasks.length;
  if (!total) return [{ text: "─".repeat(cells), fg: p.line }];
  const parts: readonly (readonly [number, Rgb])[] = [
    [tasks.filter(isDone).length, p.success], [tasks.filter(task => task.status === "running").length, p.accent],
    [tasks.filter(task => task.status === "failed").length, p.error], [tasks.filter(task => task.status === "suspended").length, p.warning],
  ];
  const edges = parts.map((_, index) => Math.round(parts.slice(0, index + 1).reduce((sum, [count]) => sum + count, 0) / total * cells));
  const last = edges.at(-1)!;
  return [...parts.map(([, fg], index) => ({ text: (index ? "╍" : "━").repeat(edges[index]! - (edges[index - 1] ?? 0)), fg })), { text: "─".repeat(cells - last), fg: p.line }]
    .filter(span => span.text);
}

export function totalTime(group: ActivityGroup, view: Pick<PaneView, "time">): number {
  return group.tasks.reduce((sum, task) => sum + (view.time(group, task)?.ms ?? 0), 0);
}

function rowFill(key: string, view: PaneView): Rgb | undefined {
  const p = view.palette;
  return view.selected === key ? p.focus : view.hovered === key ? mixRgb(p.base, p.focus, 0.5) : undefined;
}

function groupRows({ key, group, open }: ActivityItem, view: PaneView): readonly PaneRow[] {
  const p = view.palette, done = group.tasks.filter(isDone).length, complete = done === group.tasks.length && done > 0, spent = totalTime(group, view);
  const count = `${done}/${group.tasks.length}`, fill = rowFill(key, view);
  const right: Span[] = [
    ...(complete ? [{ text: "✓ ", fg: p.success }] : view.width >= WIDE_ROW ? [...progressSpans(group.tasks, BAR_CELLS, p), { text: " " }] : []),
    { text: count, fg: complete ? p.muted : p.text }, ...(spent >= 1000 && view.width >= WIDE_ROW ? [{ text: " · " + duration(spent), fg: p.muted }] : []), { text: " " }];
  const lines = clamped(oneLine(group.title), view.width - spanWidth(right) - 4, MAX_TITLE_ROWS);
  return lines.map((line, index) => {
    const left: Span[] = [{ text: index ? "   " : ` ${open ? "▾" : "▸"} `, fg: p.muted }, { text: line, bold: true, fg: complete && !open ? p.muted : p.text }];
    return { spans: index ? left : spread(left, right, view.width), action: key, key, ...(fill ? { fill } : {}) };
  });
}

function taskRows({ key, group, task }: ActivityItem, view: PaneView): readonly PaneRow[] {
  const p = view.palette, title = task!.title, status = shownStatus(task!.status, view.idle), time = view.time(group, task!), look = statusLook(status, p, view.now, time?.live);
  const active = status === "running", fill = rowFill(key, view), spent = time && time.ms >= 1000 ? duration(time.ms) + " " : "";
  const right: Span[] = spent ? [{ text: spent, fg: active ? p.accent : p.faint }] : [];
  const row = (spans: readonly Span[]): PaneRow => ({ spans, action: key, key, ...(fill ? { fill } : {}) });
  const lines = clamped(oneLine(title), view.width - spanWidth(right) - 7, MAX_TITLE_ROWS);
  const reason = view.reasons && needsAttention(task!) ? taskFacts(task!).outcome.at(-1) : undefined;
  return [...lines.map((line, index) => {
    const left: Span[] = [{ text: index ? "     " : `   ${look.glyph} `, fg: look.color }, { text: line, bold: active, fg: status === "completed" ? p.muted : p.text }];
    return row(index ? left : spread(left, right, view.width));
  }), ...(reason ? [row([{ text: "     " }, { text: fitLine(reason, Math.max(1, view.width - 6)).replace(/\x1b\[0m.*$/s, ""), fg: look.color }])] : [])];
}

export function listRows(items: readonly ActivityItem[], view: PaneView): readonly PaneRow[] {
  return items.flatMap((item, index) => item.task ? taskRows(item, view) : [...(index && (item.open || items[index - 1]!.open) ? [{ spans: [] }] : []), ...groupRows(item, view)]);
}

const text = (value: string, width: number, style: Omit<Span, "text"> = {}, lead = ""): readonly PaneRow[] =>
  wrapText(value, Math.max(2, width - lead.length), true).map((line, index) => ({ spans: [{ text: index ? " ".repeat(lead.length) : lead, fg: style.fg }, { ...style, text: line }] }));

function section(title: string, body: readonly PaneRow[], p: PanelPalette): readonly PaneRow[] {
  return body.length ? [{ spans: [] }, { spans: [{ text: title, fg: p.accent, bold: true }] }, ...body] : [];
}

function fileRows(files: readonly string[], view: PaneView): readonly PaneRow[] {
  const p = view.palette, shown = files.slice(0, MAX_FILES);
  return [...shown.flatMap(file => text(file, view.width, {}, "  ")),
    ...(files.length > shown.length ? text(tr("+ {count} altri", "+ {count} more", { count: files.length - shown.length }), view.width, { fg: p.muted }, "  ") : [])];
}

function outcomeTitle(status: string): string {
  return status === "failed" ? tr("Cosa non ha funzionato", "What went wrong") : status === "suspended" ? tr("Perché è ferma", "Why it is on hold")
    : status === "running" ? tr("Finora", "So far") : tr("Risultato", "Outcome");
}

function startsWhen(group: ActivityGroup, task: ActivityTask, groups: readonly ActivityGroup[]): string {
  const before = group.after ? groups.find(item => item.slug === group.after) : undefined;
  if (before && !before.tasks.every(isDone)) return tr("Dopo la lista «{title}»", "After the list “{title}”", { title: oneLine(before.title) });
  const earlier = group.tasks.slice(0, group.tasks.indexOf(task)).findLast(item => !isDone(item) && !needsAttention(item));
  return earlier ? tr("Dopo «{title}»", "After “{title}”", { title: oneLine(earlier.title) }) : tr("È la prossima", "It is next");
}

function taskDetail(group: ActivityGroup, task: ActivityTask, groups: readonly ActivityGroup[], view: PaneView): readonly PaneRow[] {
  const p = view.palette, w = view.width, time = view.time(group, task), status = shownStatus(task.status, view.idle), look = statusLook(status, p, view.now, time?.live), { outcome, steps, files } = taskFacts(task);
  const place = tr("{index} di {total}", "{index} of {total}", { index: group.tasks.indexOf(task) + 1, total: group.tasks.length });
  const facts = [place, ...(time && time.ms >= 1000 ? [duration(time.ms)] : []), ...(task.tokens ? [tr("{count} token", "{count} tokens", { count: formatTokenCount(task.tokens) })] : [])];
  const quiet = task.status === "completed" && !outcome.length && !steps.length && !files.length;
  return [
    ...text(oneLine(task.title), w, { bold: true }),
    { spans: [{ text: `${look.glyph} ${statusLabel(status)}`, fg: look.color, bold: true }, { text: "  " + facts.join(" · "), fg: p.muted }] },
    ...(view.canJump ? [{ spans: [] }, { spans: [{ text: `[ ${tr("Vai al punto nella chat", "Go to this point in the chat")} ]`, fg: p.accent, underline: view.hovered === JUMP_ACTION }], action: JUMP_ACTION }] : []),
    ...(task.status === "pending" ? section(tr("Quando comincia", "When it starts"), text(startsWhen(group, task, groups), w), p) : []),
    ...(status === "paused" ? section(tr("Come riprendere", "How to resume"), text(tr("Talos si è fermato qui. Scrivi «continua» nella chat per farlo riprendere.", "Talos stopped here. Write “continue” in the chat to resume."), w), p) : []),
    ...section(outcomeTitle(task.status), outcome.flatMap(row => text(row, w, needsAttention(task) ? { fg: look.color } : {})), p),
    ...section(tr("Cosa ha eseguito", "What it ran"), steps.flatMap(step => text(step, w, {}, "· ")), p),
    ...section(tr("File coinvolti", "Files involved"), fileRows(files, view), p),
    ...section(tr("Note", "Notes"), (task.notes ?? []).flatMap(note => text(oneLine(note), w, {}, "· ")), p),
    ...section(tr("Skill usate", "Skills used"), task.skills?.length ? text(task.skills.join(", "), w) : [], p),
    ...(quiet ? [{ spans: [] }, ...text(tr("Nessun altro dettaglio registrato.", "No other details were recorded."), w, { fg: p.muted })] : []),
  ];
}

function groupDetail(group: ActivityGroup, groups: readonly ActivityGroup[], view: PaneView): readonly PaneRow[] {
  const p = view.palette, w = view.width, spent = totalTime(group, view), tokens = group.tasks.reduce((sum, task) => sum + (task.tokens ?? 0), 0), done = group.tasks.filter(isDone).length;
  const totals = [taskCountLabel(group.tasks.length), ...(spent >= 1000 ? [duration(spent)] : []), ...(tokens ? [tr("{count} token", "{count} tokens", { count: formatTokenCount(tokens) })] : [])];
  const percent = ` ${group.tasks.length ? Math.round(done / group.tasks.length * 100) : 0}%`, before = group.after ? groups.find(item => item.slug === group.after)?.title ?? group.after : undefined;
  const states = ["running", "pending", "completed", "failed", "suspended"].flatMap(status => {
    const count = group.tasks.filter(task => task.status === status).length, shown = shownStatus(status, view.idle), look = statusLook(shown, p);
    return count ? [{ spans: [{ text: `${look.glyph} `, fg: look.color }, { text: `${statusLabel(shown)}  ` }, { text: String(count), fg: p.muted }] }] : [];
  });
  const files = [...new Set(group.tasks.flatMap(task => taskFacts(task).files))];
  return [
    ...text(oneLine(group.title), w, { bold: true }), ...text(totals.join(" · "), w, { fg: p.muted }), { spans: [] },
    { spans: [...progressSpans(group.tasks, Math.max(4, w - percent.length), p), { text: percent, fg: p.muted }] }, ...states,
    ...(before ? section(tr("Quando comincia", "When it starts"), text(tr("Dopo la lista «{title}»", "After the list “{title}”", { title: oneLine(before) }), w), p) : []),
    ...section(tr("File coinvolti", "Files involved"), fileRows(files, view), p),
    ...section(tr("Note", "Notes"), (group.notes ?? []).flatMap(note => text(oneLine(note), w, {}, "· ")), p),
  ];
}

export function detailRows(item: ActivityItem, groups: readonly ActivityGroup[], view: PaneView): readonly PaneRow[] {
  return item.task ? taskDetail(item.group, item.task, groups, view) : groupDetail(item.group, groups, view);
}
