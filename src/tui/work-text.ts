import type { WorkItem } from "../gobidgroup/work-queue.js";
import type { LoopReport, StopReason } from "../gobidgroup/work-runner.js";
import { tr } from "./i18n.js";
import { oneLine, plainText, truncateCells } from "./terminal-text.js";

export function workStateText(state: string): string {
  switch (state) {
    case "ready": return tr("da fare", "to do");
    case "leased": return tr("in corso", "in progress");
    case "done": return tr("completata", "completed");
    case "blocked": return tr("bloccata", "blocked");
    default: return state;
  }
}

function stopText(why: StopReason): string {
  switch (why) {
    case "coda-vuota": return tr("Non ci sono altre attività.", "There are no more tasks.");
    case "budget-item": return tr("Raggiunto il numero massimo di attività.", "Reached the maximum number of tasks.");
    case "scadenza": return tr("Tempo finito.", "Time is up.");
    case "interrotto": return tr("Fermato da te.", "Stopped by you.");
    case "errore-ripetuto": return tr("Fermato: lo stesso errore si ripete.", "Stopped: the same error keeps happening.");
  }
}

export function workQueueText(items: readonly WorkItem[]): string {
  if (!items.length) return tr("Nessuna attività in coda.", "No tasks in the queue.");
  return items.map(item => {
    const reason = item.state !== "done" && item.reason ? " · " + truncateCells(oneLine(plainText(item.reason)), 90) : "";
    const after = item.after?.length ? " · " + tr("dopo {names}", "after {names}", { names: item.after.join(", ") }) : "";
    const attempts = item.attempts > 1 ? " · " + tr("tentativo {current} di {total}", "attempt {current} of {total}", { current: item.attempts, total: item.maxAttempts }) : "";
    return `${item.id}  ${item.title} · ${workStateText(item.state)}${after}${attempts}${reason}`;
  }).join("\n");
}

export function workReportText(report: LoopReport): string {
  return stopText(report.why) + " " + tr("Completate {done}, da riprovare {retried}, bloccate {blocked} in {seconds} s.", "Completed {done}, to retry {retried}, blocked {blocked} in {seconds} s.",
    { done: report.done, retried: report.retried, blocked: report.blocked, seconds: Math.round(report.ms / 1000) });
}
