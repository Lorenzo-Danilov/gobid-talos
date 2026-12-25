import { tr } from "./i18n.js";
import type { ScrollbackLine } from "./native-scrollback.js";
import { reflowStyledLine } from "./reflow-line.js";
import { fitLine, oneLine, plainText, terminalWidth } from "./terminal-text.js";
import { duration } from "./turn-summary.js";
import { hideDetailsLabel, showDetailsLabel } from "./details-label.js";

export const CHAPTER_INSET = 2;
export const CHAPTER_RAIL = "│";
const HEADER_ID = -1_000_000;
const SPACER_ID = -2_000_000;
const MIN_TITLE = 12;
const SPIN = ["◐", "◓", "◑", "◒"];
const SPIN_FRAMES = 2;
const BEAT = ["◇", "◈", "◆", "◈"];
const BEAT_FRAMES = 3;
const RAIL_GAP = 10;
const RAIL_TRAIL = 3;

export type ChapterState = "running" | "paused" | "continued" | "completed" | "failed" | "suspended";

export interface ChapterTask {
  readonly group: string;
  readonly id: string;
  readonly title: string;
  readonly total?: number;
}

export interface TaskChapter extends ChapterTask {
  readonly serial: number;
  readonly state: ChapterState;
  readonly first: number;
  readonly last?: number;
  readonly spent: number;
  readonly since?: number;
  readonly resumed: boolean;
}

export type Chapters = readonly TaskChapter[];

export interface TaskMark { readonly task: ChapterTask; readonly state: ChapterState }

const MARK_ROW = /^\[([^\]\n]+)\] (T\d+) 0x[0-9a-f]+ -> (pending|running|completed|failed|suspended) \((.*)\)$/gim;
const ATTACHED_BODIES = /\n(?:skill abbinate|file pre-caricati)/;
const PLANNED = /\[([^\]\n]+)\](?: \([^\n]*?\))? pianificato \((\d+) attivita/;

export function taskMarks(output: string): readonly TaskMark[] {
  const text = plainText(output).split(ATTACHED_BODIES)[0]!;
  return [...text.matchAll(MARK_ROW)].map(([, group, id, state, title]) => ({
    task: { group: group!, id: id!.toUpperCase(), title: oneLine(title!).trim() },
    state: state!.toLowerCase() === "pending" ? "paused" : state!.toLowerCase() as ChapterState,
  }));
}

export function plannedTasks(output: string): { readonly group: string; readonly total: number } | undefined {
  const match = PLANNED.exec(plainText(output));
  return match ? { group: match[1]!, total: Number(match[2]) } : undefined;
}

const sameTask = (a: ChapterTask, b: ChapterTask): boolean => a.group === b.group && a.id === b.id;

export function openChapter(chapters: Chapters): TaskChapter | undefined {
  const last = chapters.at(-1);
  return last && last.last === undefined ? last : undefined;
}

export function chapterAt(chapters: Chapters, id: number): TaskChapter | undefined {
  return chapters.findLast(chapter => id >= chapter.first && (chapter.last === undefined || id <= chapter.last));
}

export const chapterTime = (chapter: TaskChapter, now: number): number =>
  chapter.spent + (chapter.since === undefined ? 0 : Math.max(0, now - chapter.since));

function closed(chapter: TaskChapter, state: ChapterState, at: number, now: number): TaskChapter {
  const { since: _since, ...rest } = chapter;
  return { ...rest, state, last: Math.max(chapter.first, at) - 1, spent: chapterTime(chapter, now) };
}

export function pauseChapter(chapters: Chapters, at: number, now: number): Chapters {
  const open = openChapter(chapters);
  return open ? [...chapters.slice(0, -1), closed(open, "paused", at, now)] : chapters;
}

export function beginChapter(chapters: Chapters, task: ChapterTask, at: number, now: number): Chapters {
  const open = openChapter(chapters);
  if (open && sameTask(open, task)) return chapters;
  const resumed = chapters.some(chapter => sameTask(chapter, task));
  const earlier = pauseChapter(chapters, at, now).map(chapter => chapter.state === "paused" && sameTask(chapter, task) ? { ...chapter, state: "continued" as const } : chapter);
  return [...earlier, { group: task.group, id: task.id, title: task.title,
    ...(task.total === undefined ? {} : { total: task.total }),
    serial: (chapters.at(-1)?.serial ?? 0) + 1, state: "running", first: at, spent: 0, since: now, resumed }];
}

export function resumeChapter(chapters: Chapters, at: number, now: number): Chapters {
  const last = chapters.at(-1);
  if (last?.state !== "paused") return chapters;
  if (last.last !== at - 1) return beginChapter(chapters, last, at, now);
  const { last: _last, ...rest } = last;
  return [...chapters.slice(0, -1), { ...rest, state: "running", since: now }];
}

export function settleChapter(chapters: Chapters, task: ChapterTask, state: ChapterState, at: number, now: number): Chapters {
  if (!chapters.some(chapter => sameTask(chapter, task))) return chapters;
  return chapters.map(chapter => !sameTask(chapter, task) ? chapter
    : chapter.last === undefined ? closed(chapter, state, at, now) : { ...chapter, state });
}

export function applyTaskMark(chapters: Chapters, mark: TaskMark, at: number, now: number): Chapters {
  return mark.state === "running" ? beginChapter(chapters, mark.task, at, now) : settleChapter(chapters, mark.task, mark.state, at, now);
}

export const shiftChapters = (chapters: Chapters, offset: number): Chapters => chapters.map(chapter => ({ ...chapter,
  first: chapter.first + offset, ...(chapter.last === undefined ? {} : { last: chapter.last + offset }) }));

export const foldsWhenSettled = (chapter: TaskChapter): boolean => chapter.state === "completed" || chapter.state === "suspended";

export interface ChapterInk {
  readonly running: (text: string) => string;
  readonly done: (text: string) => string;
  readonly failed: (text: string) => string;
  readonly waiting: (text: string) => string;
  readonly title: (text: string) => string;
  readonly muted: (text: string) => string;
  readonly rail: (light: number, text: string) => string;
}

const same = (text: string): string => text;
export const PLAIN_CHAPTER_INK: ChapterInk = { running: same, done: same, failed: same, waiting: same, title: same, muted: same, rail: (_light, text) => text };

export const spinGlyph = (frame: number): string => SPIN[Math.floor(frame / SPIN_FRAMES) % SPIN.length]!;
export const beatGlyph = (frame: number): string => BEAT[Math.floor(frame / BEAT_FRAMES) % BEAT.length]!;

export function railLight(row: number, frame: number, height: number): number {
  const distance = frame % (Math.max(1, height) + RAIL_GAP) - row;
  return distance < 0 || distance > RAIL_TRAIL ? 0 : 1 - distance / (RAIL_TRAIL + 1);
}

export function litRail(text: string, row: number, frame: number, height: number, ink: ChapterInk): string {
  const prefix = railPrefix(ink);
  return text.startsWith(prefix) ? " " + ink.rail(railLight(row, frame, height), CHAPTER_RAIL) + text.slice(prefix.length) : text;
}

const headerEntry = (chapter: TaskChapter): ScrollbackLine =>
  ({ id: chapterHeaderId(chapter.serial), text: " " + (oneLine(plainText(chapter.title)) || chapter.id), chapter: chapter.serial });

export function pinChapter(rows: readonly (ScrollbackLine | undefined)[], chapter: TaskChapter, pinnedRows: number): readonly (ScrollbackLine | undefined)[] {
  const { serial } = chapter;
  if (rows.some(row => row?.chapter === serial)) return rows;
  const gap = pinnedRows ? rows.indexOf(undefined, pinnedRows) : -1;
  const index = gap < 0 ? pinnedRows : gap + 1;
  if (index >= rows.length - 1 || rows[index]?.railed !== serial) return rows;
  return rows.map((row, position) => position === index ? headerEntry(chapter) : row);
}

function chapterGlyph(chapter: TaskChapter, frame: number, ink: ChapterInk): string {
  switch (chapter.state) {
    case "running": return ink.running(spinGlyph(frame));
    case "completed": return ink.done("✓");
    case "failed": return ink.failed("×");
    case "suspended": return ink.waiting("‖");
    default: return ink.muted("○");
  }
}

function chapterMeta(chapter: TaskChapter, now: number): readonly string[] {
  const position = Number(chapter.id.slice(1)), time = chapterTime(chapter, now);
  return [
    ...(chapter.total && chapter.total > 1 && position <= chapter.total ? [`${position}/${chapter.total}`] : []),
    ...(chapter.state === "failed" ? [tr("non riuscita", "failed")] : chapter.state === "suspended" ? [tr("sospesa", "suspended")]
      : chapter.state === "paused" ? [tr("in pausa", "paused")] : []),
    ...(chapter.resumed ? [tr("continua", "continued")] : []),
    ...(time >= 1000 ? [duration(time)] : []),
  ];
}

export interface ChapterHeaderView {
  readonly columns: number;
  readonly frame: number;
  readonly now: number;
  readonly operations: number;
  readonly open: boolean;
  readonly ink: ChapterInk;
  readonly button: (text: string) => string;
}

export function chapterHeader(chapter: TaskChapter, view: ChapterHeaderView): string {
  const { ink, operations } = view, width = Math.max(1, view.columns - 1);
  const action = view.open ? chapter.state === "running" ? "" : hideDetailsLabel()
    : showDetailsLabel(!operations ? "" : operations === 1 ? tr("1 operazione", "1 operation") : tr("{count} operazioni", "{count} operations", { count: operations }));
  const room = (meta: readonly string[], label: string): number =>
    width - 3 - (meta.length ? 2 + terminalWidth(meta.join(" · ")) : 0) - (label ? 2 + terminalWidth(label) : 0);
  const title = oneLine(plainText(chapter.title)) || chapter.id, wanted = Math.min(terminalWidth(title), Math.max(MIN_TITLE, Math.floor(width / 2)));
  let meta = chapterMeta(chapter, view.now), label = action;
  while (meta.length && room(meta, label) < wanted) meta = meta.slice(0, -1);
  if (label && room(meta, label) < wanted) label = Array.from(label)[0]!;
  const paintTitle = chapter.state === "running" ? ink.title : chapter.state === "failed" ? ink.failed : ink.muted;
  return fitLine(" " + chapterGlyph(chapter, view.frame, ink) + " " + paintTitle(plainText(fitLine(title, Math.max(1, room(meta, label)))))
    + (meta.length ? "  " + ink.muted(meta.join(" · ")) : "") + (label ? "  " + view.button(label) : ""), width);
}

export const chapterHeaderId = (serial: number): number => HEADER_ID - serial;

export interface ChapterLayer {
  readonly columns: number;
  readonly ink: ChapterInk;
  readonly isOpen: (chapter: TaskChapter) => boolean;
  readonly cache: WeakMap<ScrollbackLine, readonly ScrollbackLine[]>;
}

const blank = (entry: ScrollbackLine): boolean => !plainText(entry.text).trim();
export const railPrefix = (ink: ChapterInk): string => " " + ink.rail(0, CHAPTER_RAIL);

export function railedEntries(entries: readonly ScrollbackLine[], serial: number, layer: Pick<ChapterLayer, "columns" | "ink" | "cache">): readonly ScrollbackLine[] {
  const prefix = railPrefix(layer.ink), room = Math.max(1, layer.columns - 1 - CHAPTER_INSET);
  return entries.flatMap(entry => {
    const cached = layer.cache.get(entry);
    if (cached) return cached;
    const rows = terminalWidth(entry.text) <= room ? [entry.text] : reflowStyledLine(entry.text, room);
    const railed = rows.map(text => ({ ...entry, text: prefix + text, railed: serial }));
    layer.cache.set(entry, railed);
    return railed;
  });
}

export function chapterEntries(source: readonly ScrollbackLine[], chapters: Chapters, layer: ChapterLayer): readonly ScrollbackLine[] {
  if (!chapters.length) return source;
  const out: ScrollbackLine[] = [];
  let next = 0, index = 0, stacked = false;
  const spacer = (serial: number): void => {
    const last = out.at(-1);
    if (last && !blank(last)) out.push({ id: SPACER_ID - serial, text: "" });
  };
  const draw = (chapter: TaskChapter, body: readonly ScrollbackLine[]): void => {
    const open = layer.isOpen(chapter), from = body.findIndex(entry => !blank(entry));
    const until = body.findLastIndex(entry => !blank(entry)) + 1;
    if (!stacked) spacer(chapter.serial);
    out.push(headerEntry(chapter));
    stacked = !open || from < 0;
    if (!stacked) for (const entry of railedEntries(body.slice(from, until), chapter.serial, layer)) out.push(entry);
  };
  while (index < source.length || next < chapters.length) {
    const chapter = chapters[next], entry = source[index];
    const at = entry ? entry.at ?? entry.id : Infinity;
    if (chapter && at >= chapter.first) {
      const start = index;
      while (index < source.length) {
        const inside = source[index]!, id = inside.at ?? (inside.id > 0 ? inside.id : chapter.first);
        if (chapter.last !== undefined && id > chapter.last) break;
        index++;
      }
      draw(chapter, source.slice(start, index));
      next++;
      continue;
    }
    if (!entry) break;
    if (stacked && blank(entry)) { index++; continue; }
    if (!blank(entry) && (stacked || out.at(-1)?.railed !== undefined)) spacer(chapters.length + index + 1);
    stacked = false;
    out.push(entry);
    index++;
  }
  return out;
}
