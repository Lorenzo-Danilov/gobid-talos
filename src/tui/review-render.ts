import { tr } from "./i18n.js";
import type { TuiTheme } from "./branding.js";
import type { ReviewEntry, ReviewState, ReviewStore } from "./review-store.js";
import { teamEntries } from "./review-team.js";
import { fitLine, oneLine, padLine, terminalWidth, wrapText } from "./terminal-text.js";
import { reviewButton, reviewRow } from "./review-style.js";
import { themePanel } from "./panel-kit.js";
import { fgRgb } from "./rgb.js";

export interface ReviewContext {
  readonly cwd: string;
  readonly model: string;
  readonly permissions: string;
  readonly sessionId: string;
  readonly usage?: string;
  readonly context?: string;
  readonly plan?: string;
}
export const reviewTabNames = (): readonly string[] => [tr("Riepilogo", "Summary"), tr("Attività", "Activity"), tr("Modifiche", "Changes"), tr("Team", "Team"), tr("Problemi", "Problems")];
export function stateLabel(state: ReviewState): string {
  return state === "running" ? tr("in corso", "in progress") : state === "ok" ? tr("riuscita", "succeeded")
    : state === "error" ? tr("errore", "error") : state === "stopped" ? tr("interrotta", "stopped") : tr("nota", "note");
}
export function stateMark(state: ReviewState, t: TuiTheme): string {
  return state === "running" ? t.accent("◌") : state === "ok" ? t.green("✓")
    : state === "error" ? t.red("×") : state === "stopped" ? t.yellow("–") : t.muted("·");
}
export function entryDuration(entry: ReviewEntry): string {
  if (!entry.startedAt) return "";
  const end = entry.endedAt ?? (entry.state === "running" ? Date.now() : entry.startedAt);
  const seconds = Math.max(0, Math.floor((end - entry.startedAt) / 1000));
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}
export function reviewTabs(tab: number, width: number, t: TuiTheme, navigating = true, hovered = -1): string {
  if (!navigating) return t.muted(reviewTabNames()[tab] + " / ") + t.bold(tr("Dettaglio", "Detail"));
  const full = reviewTabNames().map((label, i) => reviewButton(`[${i + 1} ${label}]`, i === tab, i === hovered, themePanel(t))).join(" ");
  if (terminalWidth(full) <= width) return full;
  return reviewButton(`[${tab + 1} ${reviewTabNames()[tab]}]`, true, false, themePanel(t)) + t.dim("   ← → " + tr("sezioni", "sections"));
}

export function reviewNextStep(store: ReviewStore): { tab: number; label: string } {
  const entries = store.entries();
  if (entries.some(e => e.state === "error" || e.state === "stopped")) return { tab: 4, label: tr("Guarda i problemi", "Look at the problems") };
  if (entries.some(e => e.change || e.kind === "file")) return { tab: 2, label: tr("Controlla le modifiche", "Check the changes") };
  return { tab: 1, label: tr("Guarda cosa è stato fatto", "See what was done") };
}

export function overview(store: ReviewStore, context: ReviewContext, width: number, t: TuiTheme, expanded = false): readonly string[] {
  const entries = store.entries();
  const tools = entries.filter(e => e.kind === "tool");
  const active = tools.filter(e => e.state === "running");
  const failed = entries.filter(e => e.state === "error" || e.state === "stopped");
  const changed = entries.filter(e => e.change || e.kind === "file");
  const done = tools.filter(e => e.state === "ok").length;
  const files = new Set(changed.map(e => e.target)).size;
  const metrics = [tr("{p0} operazioni", "{p0} operations", { p0: tools.length }), tr("{p0} riuscite", "{p0} succeeded", { p0: done }), `${files} file`, tr("{p0} da controllare", "{p0} to check", { p0: failed.length })];
  const rows: string[] = [t.bold(t.silver(tr("Sessione", "Session"))), ""];
  const palette = themePanel(t);
  const metricColors = [palette.accent, palette.success, palette.muted, failed.length ? palette.error : palette.success];
  if (width >= 60) rows.push(metrics.map((metric, index) => fgRgb(metricColors[index]!) + metric + "\x1b[0m").join(t.muted("   ·   ")));
  else rows.push(...metrics.map((metric, index) => fgRgb(metricColors[index]!) + metric + "\x1b[0m"));
  rows.push("");
  const field = (label: string, value: string, full = expanded): void => {
    const prefix = t.muted(padLine(label, 10));
    const body = wrapText(value, Math.max(2, width - 10)).slice(0, full ? undefined : 3);
    body.forEach((line, i) => rows.push(fitLine((i ? " ".repeat(10) : prefix) + line, width)));
  };
  field(tr("Stato", "Status"), store.label);
  if (entries.length) {
    rows.push("");
    rows.push(reviewButton(`[ ${reviewNextStep(store).label} ]`, false, false, themePanel(t)));
    if (failed.length) rows.push(...wrapText(tr("In Problemi trovi gli errori e quello che si è interrotto.", "Problems shows the errors and what was interrupted."), width).map(t.muted));
    else if (files) rows.push(...wrapText(tr("In Modifiche confronti i file prima e dopo.", "Changes compares the files before and after."), width).map(t.muted));
    rows.push("");
  }
  const agents = teamEntries(store);
  if (agents.length) field("Team", tr("{p0} collaboratori · {p1} al lavoro · 4 Team per seguirli", "{p0} agents · {p1} working · 4 Team to follow them", { p0: agents.length, p1: agents.filter(e => e.state === "running").length }));
  if (active.length) {
    for (const e of active.slice(0, 2)) rows.push(fitLine(stateMark(e.state, t) + ` ${e.title}  ` + t.muted(oneLine(e.target)), width));
    if (active.length > 2) rows.push(t.dim(tr("+{p0} in corso · 2 Attività", "+{p0} in progress · 2 Activity", { p0: (active.length - 2) })));
  }
  if (store.goal) {
    field(tr("Obiettivo", "Goal"), store.goal);
  }
  if (context.plan) field(tr("Piano", "Plan"), context.plan);
  if (expanded) {
    rows.push("");
    field(tr("Progetto", "Project"), context.cwd);
    field(tr("Modello", "Model"), context.model + ` · ${context.permissions}`);
    field(tr("Sessione", "Session"), context.sessionId, true);
    if (context.usage) field(tr("Consumi", "Usage"), context.usage, true);
    if (context.context) field(tr("Contesto", "Context"), context.context, true);
  }
  if (!entries.length) rows.push(...wrapText(tr("Ancora niente da vedere: qui compare quello che Talos fa.", "Nothing to see yet: what Talos does appears here."), width).map(t.muted));
  return rows;
}

export function entryRows(entry: ReviewEntry, selected: boolean, width: number, t: TuiTheme, index = 0, hovered = false): readonly string[] {
  const lead = selected ? t.accent("▸") : " ";
  const titleWidth = width >= 70 ? 13 : width >= 45 ? 9 : 0;
  const title = titleWidth ? padLine(fitLine(selected ? t.bold(entry.title) : entry.title, titleWidth), titleWidth) + " " : "";
  const prefix = lead + " " + stateMark(entry.state, t) + " " + title;
  const meta = [entry.actor !== "Talos" && width >= 70 ? oneLine(entry.actor) : "", width >= 55 ? entryDuration(entry) : ""].filter(Boolean).join(" · ");
  const suffix = meta ? " " + t.muted(fitLine(meta, Math.min(22, Math.floor(width / 4)))) : "";
  const targetWidth = Math.max(1, width - terminalWidth(prefix) - terminalWidth(suffix));
  const target = oneLine(entry.target) || entry.title;
  return [reviewRow(fitLine(prefix + padLine(selected ? t.bold(target) : t.muted(target), targetWidth) + suffix, width), width, index, selected, entry.state, hovered, themePanel(t))];
}
