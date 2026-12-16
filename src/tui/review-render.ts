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
export const REVIEW_TABS = ["Riepilogo", "Attività", "Modifiche", "Team", "Problemi"] as const;
export const STATE_LABELS: Readonly<Record<ReviewState, string>> = {
  running: "in corso", ok: "riuscita", error: "errore", stopped: "interrotta", info: "nota",
};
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
  if (!navigating) return t.muted(REVIEW_TABS[tab] + " / ") + t.bold("Dettaglio");
  const full = REVIEW_TABS.map((label, i) => reviewButton(`[${i + 1} ${label}]`, i === tab, i === hovered, themePanel(t))).join(" ");
  if (terminalWidth(full) <= width) return full;
  return reviewButton(`[${tab + 1} ${REVIEW_TABS[tab]}]`, true, false, themePanel(t)) + t.dim("   ← → sezioni");
}

export function reviewNextStep(store: ReviewStore): { tab: number; label: string } {
  const entries = store.entries();
  if (entries.some(e => e.state === "error" || e.state === "stopped")) return { tab: 4, label: "Esamina i problemi" };
  if (entries.some(e => e.change || e.kind === "file")) return { tab: 2, label: "Controlla le modifiche" };
  return { tab: 1, label: "Esplora le attività" };
}

export function overview(store: ReviewStore, context: ReviewContext, width: number, t: TuiTheme, expanded = false): readonly string[] {
  const entries = store.entries();
  const tools = entries.filter(e => e.kind === "tool");
  const active = tools.filter(e => e.state === "running");
  const failed = entries.filter(e => e.state === "error" || e.state === "stopped");
  const changed = entries.filter(e => e.change || e.kind === "file");
  const done = tools.filter(e => e.state === "ok").length;
  const files = new Set(changed.map(e => e.target)).size;
  const metrics = [`${tools.length} operazioni`, `${done} ok`, `${files} file`, `${failed.length} da esaminare`];
  const rows: string[] = [t.bold(t.silver("Sessione")), ""];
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
  field("Stato", store.label);
  if (entries.length) {
    rows.push("");
    rows.push(reviewButton(`[ ${reviewNextStep(store).label} ]`, false, false, themePanel(t)));
    if (failed.length) rows.push(...wrapText("Apri Problemi per leggere gli errori e le operazioni interrotte.", width).map(t.muted));
    else if (files) rows.push(...wrapText("Apri Modifiche per confrontare il contenuto prima e dopo.", width).map(t.muted));
    rows.push("");
  }
  const agents = teamEntries(store);
  if (agents.length) field("Team", `${agents.length} collaboratori · ${agents.filter(e => e.state === "running").length} attivi · 4 Team per seguire ciascuno`);
  if (active.length) {
    for (const e of active.slice(0, 2)) rows.push(fitLine(stateMark(e.state, t) + ` ${e.title}  ` + t.muted(oneLine(e.target)), width));
    if (active.length > 2) rows.push(t.dim(`+${active.length - 2} in corso · 2 Attività`));
  }
  if (store.goal) {
    field("Obiettivo", store.goal);
  }
  if (context.plan) field("Piano", context.plan);
  if (expanded) {
    rows.push("");
    field("Progetto", context.cwd);
    field("Modello", context.model + ` · ${context.permissions}`);
    field("Sessione", context.sessionId, true);
    if (context.usage) field("Consumi", context.usage, true);
    if (context.context) field("Contesto", context.context, true);
  }
  if (!entries.length) rows.push(...wrapText("Nessuna attività da esaminare. Le operazioni compariranno qui durante il lavoro.", width).map(t.muted));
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
