import type { PlanLimits, PlanLimitWindow } from "../core/types.js";
import type { TuiTheme } from "./branding.js";
import { formatTokenCount } from "./cost-tracker.js";
import { isSubscription, type SessionUsageState } from "./session-usage.js";
import { buildStatusLine, DEFAULT_ORDER, type StatusData, type StatusOptions } from "./status-line.js";
import { fitLine, oneLine, terminalWidth } from "./terminal-text.js";
import { autoCompactNotice, autoCompactPercentLeft, buildContextBar } from "./context-bar.js";
import { getLanguage, tr } from "./i18n.js";

export function sessionUsageExplanation(): string {
  return tr(
    "I token cumulati sono la somma delle chiamate della sessione, inclusi input ripetuti e cache: non sono il contesto di una singola richiesta. Talos seleziona informazioni rilevanti e gestisce la cronologia con recupero e compattazione secondo la configurazione. Questo non annulla i consumi registrati dal provider. ≥ indica un totale parziale: il consumo noto è almeno quello mostrato. Il contesto indicato è una stima locale, non una misura esatta del payload inviato.",
    "Cumulative tokens sum the session's calls, including repeated input and cache: they are not the context of a single request. Talos selects relevant information and manages history through retrieval and compaction according to configuration. This does not erase usage recorded by the provider. ≥ indicates a partial total: known usage is at least the amount shown. The displayed context is a local estimate, not an exact measurement of the payload sent.");
}

type UsageState = Pick<SessionUsageState, "limits" | "incomplete" | "missing" | "unsaved">;
const shortLabel = (label: string): string => label.replace("Limite 5 ore", "5h").replace("Settimanale", tr("7g", "7d")).replace("Finestra ", "");
const remainingPercent = (window: PlanLimitWindow): string | undefined => window.status === "rejected" ? "0%"
  : window.utilization !== undefined ? `${Math.round(Math.max(0, Math.min(1, 1 - window.utilization)) * 100)}%` : undefined;
function windowText(limits: PlanLimits, now: number, detail: boolean): string[] {
  const stale = now - limits.capturedAt > 5 * 60_000;
  return limits.windows.map(window => {
    const expired = window.resetAt !== undefined && window.resetAt <= now;
    const percent = remainingPercent(window);
    const remaining = percent !== undefined ? `${percent} ${tr("disponibile", "remaining")}`
      : window.remaining !== undefined ? `${formatTokenCount(window.remaining)} ${window.unit ?? ""} ${tr("disponibili", "remaining")}` : tr("quota non comunicata", "quota unavailable");
    const label = window.label === "Secondaria" ? tr("Quota 2 (durata ignota)", "Quota 2 (window unknown)") : window.label === "Primaria" ? tr("Quota 1 (durata ignota)", "Quota 1 (window unknown)") : shortLabel(window.label);
    let text = `${label} ${remaining}`;
    if (window.status === "rejected") text += tr(" · limite raggiunto", " · limit reached");
    if (expired || stale) text += tr(" (dato non recente)", " (outdated)");
    if (detail) text += ` · ${resetCountdown(window.resetAt, now)}`
      + (window.resetAt ? ` (${new Date(window.resetAt).toLocaleString(getLanguage())})` : "");
    return text;
  });
}

export function subscriptionDetails(providerId: string, limits: PlanLimits | undefined, t: TuiTheme, now = Date.now()): string[] {
  if (!isSubscription(providerId) && !limits) return [];
  const rows = [t.bold(`\n  ${isSubscription(providerId) ? tr("Abbonamento", "Subscription") : tr("Limiti provider", "Provider limits")} · ${providerId}`)];
  if (!limits?.windows.length) rows.push(t.dim(tr("    Quota non comunicata dal provider. Si aggiorna quando arriva una risposta con i limiti.", "    Quota unavailable. Updates when the provider reports limits in a response.")));
  else {
    rows.push(...windowText(limits, now, true).map(text => t.silver(`    ${text}`)));
    rows.push(t.dim(`    ${tr("Ultimo aggiornamento", "Last update")}: ${new Date(limits.capturedAt).toLocaleString(getLanguage())}`));
  }
  if (isSubscription(providerId)) rows.push(t.dim(tr("    Quota condivisa dell'account, distinta dai token di questa sessione.", "    Shared account quota, separate from this session's token usage.")));
  return rows;
}

function resetCountdown(resetAt: number | undefined, now: number): string {
  if (resetAt === undefined) return tr("reset n/d", "reset n/a");
  if (resetAt <= now) return tr("reset atteso", "reset pending");
  const minutes = Math.ceil((resetAt - now) / 60_000);
  if (minutes >= 1440) return `reset ${Math.floor(minutes / 1440)}${tr("g", "d")} ${Math.floor(minutes % 1440 / 60)}h`;
  if (minutes >= 60) return `reset ${Math.floor(minutes / 60)}h ${minutes % 60}m`;
  return `reset ${minutes}m`;
}

function footerWindows(limits: PlanLimits | undefined, providerId: string): readonly PlanLimitWindow[] {
  const session = limits?.windows.find(w => w.id === "5h" || w.label === "Limite 5 ore");
  const weekly = limits?.windows.find(w => w.id === "7d" || w.label === "Settimanale");
  const known = [session, weekly].filter((w): w is PlanLimitWindow => w !== undefined);
  const blocked = limits?.windows.filter(w => w.status === "rejected" && !w.id.startsWith("overage")) ?? [];
  for (const window of blocked) if (!known.includes(window)) known.push(window);
  known.sort((a, b) => Number(b.status === "rejected") - Number(a.status === "rejected"));
  if (known.length) return known;
  if (isSubscription(providerId)) return [{ id: "5h", label: "Limite 5 ore" }, { id: "7d", label: "Settimanale" }];
  return limits?.windows.slice(0, 1) ?? [];
}

function quotaText(window: PlanLimitWindow, limits: PlanLimits | undefined, t: TuiTheme, now: number, reset = false): string {
  const old = !!limits && (now - limits.capturedAt > 5 * 60_000 || (window.resetAt !== undefined && window.resetAt <= now));
  const percent = remainingPercent(window);
  const text = `${shortLabel(window.label)} ${old ? "~" : ""}${percent ?? tr("n/d", "n/a")}${percent ? ` ${tr("rim.", "left")}` : ""}`;
  const quotaColor = window.id === "5h" || window.label === "Limite 5 ore" ? "166;126;147"
    : window.id === "7d" || window.label === "Settimanale" ? "128;155;133" : undefined;
  const paint = window.status === "rejected" || (window.utilization ?? 0) >= 0.9 ? t.yellow
    : quotaColor ? (text: string) => `\x1b[38;2;${quotaColor}m${text}\x1b[39m` : old ? t.yellow : t.muted;
  return paint(text) + (reset ? t.dim(` · ${resetCountdown(window.resetAt, now)}`) : "");
}

export function buildUsageFooter(d: StatusData, t: TuiTheme, state: UsageState, providerId: string,
  opts: StatusOptions & { quotaInComposer?: boolean } = {}, now = Date.now()): readonly string[] {
  const width = Math.max(1, d.width - 3);
  const known = d.contextTokens !== undefined && Number.isFinite(d.contextTokens) && d.contextTokens >= 0
    && d.contextWindow !== undefined && Number.isFinite(d.contextWindow) && d.contextWindow > 0;
  const left = known ? autoCompactPercentLeft(d.contextTokens!, d.contextAutoCompactAt) : null;
  const warning = (state.unsaved ? t.yellow(tr(" · non salvati", " · unsaved")) : "")
    + (left !== null ? t.dark(" · ") + (left <= 5 ? t.yellow : t.muted)(autoCompactNotice(left, width)) : "");
  const context = known
    ? buildContextBar(d.contextTokens!, d.contextWindow!, d.contextArchive ?? [], width, t, warning, d.contextAutoCompactAt)
    : t.muted(tr("Contesto~ n/d", "Context~ n/a")) + warning;
  const limits = state.limits.get(providerId);
  const windows = opts.quotaInComposer ? [] : footerWindows(limits, providerId);
  const separator = t.dim(" · ");
  const effort = d.effort ? t.muted(oneLine(d.effort)) : "";
  const suffix = [d.fast ? t.accent("fast") : "", effort].filter(Boolean).join(separator);
  const model = oneLine(d.model).split("/").pop() || oneLine(d.model);
  const quotaBudget = windows[0] && width >= 21 ? terminalWidth(quotaText(windows[0], limits, t, now)) + 2 : 0;
  const modelBudget = Math.max(1, width - terminalWidth(suffix) - (suffix ? 3 : 0) - quotaBudget);
  let runtime = t.silver(fitLine(model, modelBudget)) + (suffix ? separator + suffix : "");
  const fits = (left: string, right: string): boolean => terminalWidth(left) + terminalWidth(right) + (right ? 2 : 0) <= width;
  const parts: string[] = [];
  for (const window of windows) {
    const candidate = quotaText(window, limits, t, now);
    if (fits(runtime, [...parts, candidate].join(separator))) parts.push(candidate);
    else break;
  }
  for (let i = 0; i < parts.length; i++) {
    if (windows[i]!.resetAt === undefined) continue;
    const withReset = [...parts];
    withReset[i] = quotaText(windows[i]!, limits, t, now, true);
    if (fits(runtime, withReset.join(separator))) parts[i] = withReset[i]!;
  }
  const right = parts.join(separator);
  const order = [...new Set(opts.order ?? DEFAULT_ORDER)].filter(id => !["usage", "ctx", "model", "effort"].includes(id));
  const extra = order.length || opts.render ? buildStatusLine(d, t, { ...opts, order }).trim() : "";
  if (extra && fits(runtime + separator + extra, right)) runtime += separator + extra;
  if (opts.quotaInComposer) {
    const room = Math.max(0, width - terminalWidth(runtime) - 3);
    if (room >= 10) {
      const compact = known ? buildContextBar(d.contextTokens!, d.contextWindow!, d.contextArchive ?? [], room, t, warning) : fitLine(context, room);
      runtime += " ".repeat(Math.max(2, width - terminalWidth(runtime) - terminalWidth(compact))) + compact;
    }
    return ["", fitLine("  " + runtime, Math.max(1, d.width - 1))];
  }
  if (right) runtime += " ".repeat(Math.max(2, width - terminalWidth(runtime) - terminalWidth(right))) + right;
  return [context, runtime].map(row => fitLine("  " + row, Math.max(1, d.width - 1)));
}


export function composerUsageHint(state: UsageState, providerId: string, t: TuiTheme, now = Date.now(), width = 100): string {
  const limits = state.limits.get(providerId);
  if (!limits?.windows.length) return "";
  const parts = footerWindows(limits, providerId).filter(window => remainingPercent(window) !== undefined)
    .map(window => quotaText(window, limits, t, now));
  if (!parts.length) return "";
  const intro = width < 45 ? tr("Quota: ", "Usage left: ") : tr("Quota rimasta: ", "Your usage left: ");
  return fitLine(t.muted(intro) + parts.join(t.dim(" · ")), Math.max(1, width));
}
