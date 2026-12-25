import { redactSecrets } from "../core/secrets.js";
import { commandPhrase } from "./command-title.js";
import { fileLabel, isTempPath } from "./file-label.js";
import { getLanguage, tr } from "./i18n.js";
import { chapterTime, type Chapters, type TaskChapter } from "./task-chapters.js";
import { oneLine, plainText } from "./terminal-text.js";

export interface ActivityTask {
  readonly id: string;
  readonly title: string;
  readonly status: string;
  readonly notes?: readonly string[];
  readonly evidence?: readonly string[];
  readonly files?: readonly string[];
  readonly skills?: readonly string[];
  readonly tokens?: number;
}

export interface ActivityGroup {
  readonly key?: string;
  readonly slug?: string;
  readonly after?: string;
  readonly title: string;
  readonly tasks: readonly ActivityTask[];
  readonly notes?: readonly string[];
}

export type ActivityFilter = "all" | "open" | "done" | "attention";
export const ACTIVITY_FILTERS: readonly ActivityFilter[] = ["all", "open", "done", "attention"];

export interface TaskFacts { readonly outcome: readonly string[]; readonly steps: readonly string[]; readonly files: readonly string[] }
export interface TaskTime { readonly ms: number; readonly live: boolean }

export interface ActivityItem {
  readonly key: string;
  readonly token: string;
  readonly group: ActivityGroup;
  readonly task?: ActivityTask;
  readonly open: boolean;
}

export interface ActivityQuery {
  readonly filter: ActivityFilter;
  readonly text: string;
  readonly toggled: ReadonlyMap<string, boolean>;
}

const RECORDED = /^tool=(\w+); target=([\s\S]*?); result=/;
const CHANGES_FILE: ReadonlySet<string> = new Set(["write_file", "edit_file"]);
const STEP_WIDTH = 120;
const facts = new WeakMap<ActivityTask, { readonly language: string; readonly value: TaskFacts }>();

export const groupToken = (group: ActivityGroup, index: number): string => encodeURIComponent(group.key ?? group.slug ?? String(index));
export const isDone = (task: ActivityTask): boolean => task.status === "completed";
export const needsAttention = (task: ActivityTask): boolean => task.status === "failed" || task.status === "suspended";

export function matchesFilter(task: ActivityTask, filter: ActivityFilter): boolean {
  return filter === "all" || (filter === "done" ? isDone(task) : filter === "open" ? !isDone(task) : needsAttention(task));
}

function readFacts(task: ActivityTask): TaskFacts {
  const outcome: string[] = [], steps = new Set<string>(), files = new Set<string>((task.files ?? []).map(path => fileLabel(path)));
  for (const row of task.evidence ?? []) {
    const recorded = RECORDED.exec(row);
    if (!recorded) { const text = oneLine(redactSecrets(plainText(row))); if (text) outcome.push(text); continue; }
    const [, tool = "", target = ""] = recorded;
    if (CHANGES_FILE.has(tool)) { if (!isTempPath(target)) files.add(oneLine(fileLabel(target))); continue; }
    if (tool !== "bash") continue;
    const phrase = commandPhrase(target) ?? tr("Esegue {command}", "Runs {command}", { command: oneLine(redactSecrets(plainText(target))) });
    steps.add(phrase.length > STEP_WIDTH ? phrase.slice(0, STEP_WIDTH - 1) + "…" : phrase);
  }
  return { outcome, steps: [...steps], files: [...files] };
}

export function taskFacts(task: ActivityTask): TaskFacts {
  const language = getLanguage(), known = facts.get(task);
  if (known?.language === language) return known.value;
  const value = readFacts(task);
  facts.set(task, { language, value });
  return value;
}

export function taskChapters(chapters: Chapters, group: ActivityGroup, task: ActivityTask): readonly TaskChapter[] {
  const title = oneLine(task.title);
  return chapters.filter(chapter => chapter.group === group.slug && chapter.id === task.id && oneLine(chapter.title) === title);
}

export function taskTime(chapters: Chapters, group: ActivityGroup, task: ActivityTask, now: number): TaskTime | undefined {
  const mine = taskChapters(chapters, group, task);
  if (!mine.length) return undefined;
  return { ms: mine.reduce((sum, chapter) => sum + chapterTime(chapter, now), 0), live: mine.some(chapter => chapter.since !== undefined) };
}

const words = (text: string): readonly string[] => text.toLocaleLowerCase().split(/\s+/).filter(Boolean);

function matchesText(group: ActivityGroup, task: ActivityTask, wanted: readonly string[]): boolean {
  if (!wanted.length) return true;
  const { outcome, files } = taskFacts(task);
  const text = [group.title, task.id, task.title, ...outcome, ...files, ...(task.notes ?? [])].join(" ").toLocaleLowerCase();
  return wanted.every(word => text.includes(word));
}

export function orderedGroups(groups: readonly ActivityGroup[]): readonly { readonly group: ActivityGroup; readonly token: string; readonly done: boolean }[] {
  const all = groups.map((group, index) => ({ group, token: groupToken(group, index), done: group.tasks.length > 0 && group.tasks.every(isDone) }));
  return [...all.filter(item => !item.done), ...all.filter(item => item.done).reverse()];
}

export function activityItems(groups: readonly ActivityGroup[], query: ActivityQuery): readonly ActivityItem[] {
  const wanted = words(query.text), narrowed = wanted.length > 0 || query.filter !== "all";
  return orderedGroups(groups).flatMap(({ group, token, done }, position): ActivityItem[] => {
    const tasks = group.tasks.filter(task => matchesFilter(task, query.filter) && matchesText(group, task, wanted));
    if (narrowed && !tasks.length) return [];
    const open = query.toggled.get(token) ?? (narrowed || !done || position === 0);
    return [{ key: `group:${token}`, token, group, open }, ...(open ? tasks.map(task => ({ key: `${token}:${task.id}`, token, group, task, open })) : [])];
  });
}

export function currentItem(items: readonly ActivityItem[]): ActivityItem | undefined {
  const tasks = items.filter(item => item.task);
  return tasks.find(item => item.task!.status === "running") ?? tasks.find(item => needsAttention(item.task!))
    ?? tasks.find(item => !isDone(item.task!)) ?? items[0];
}

export function activityChecklist(group: ActivityGroup, label: (task: ActivityTask) => string): string {
  const rows = group.tasks.map(task => {
    const outcome = taskFacts(task).outcome.at(-1);
    return `- [${isDone(task) ? "x" : " "}] ${oneLine(task.title)}${isDone(task) ? "" : ` (${label(task)})`}${outcome ? `\n  ${outcome}` : ""}`;
  });
  return [`## ${oneLine(group.title)} (${group.tasks.filter(isDone).length}/${group.tasks.length})`, "", ...rows].join("\n") + "\n";
}
