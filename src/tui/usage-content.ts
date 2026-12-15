import type { PlanLimits, PlanLimitWindow } from "../core/types.js";
import type { CostSnapshot } from "./cost-tracker.js";
import { formatTokenCount, promptTokens } from "./cost-tracker.js";
import type { TuiTheme } from "./branding.js";
import { fitLine, oneLine, plainText, terminalWidth } from "./terminal-text.js";
import { tr } from "./i18n.js";
import type { RouterWallet } from "./usage-screen.js";

export interface UsageBlock {
  readonly title: string;
  readonly rows: readonly string[];
}
export const usageDollars = (value: unknown): string => typeof value === "number" && Number.isFinite(value) ? `$${value.toFixed(4)}` : "—";
const numeric = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const rgbPaint = (rgb: string) => (text: string): string => `\x1b[38;2;${rgb}m${text}\x1b[39m`;
const pink = rgbPaint("181;139;163");
const green = rgbPaint("143;179;153");
const blue = rgbPaint("148;177;208");
const purple = rgbPaint("171;158;201");

export function usageMeter(fraction: number, size: number, paint: (text: string) => string, t: TuiTheme): string {
  size = Math.max(0, size);
  const count = Math.round(Math.max(0, Math.min(1, fraction)) * size);
  return paint("━".repeat(count)) + t.dark("━".repeat(size - count));
}
function cell(value: string, width: number, right = false): string {
  const text = fitLine(value, width);
  const padding = " ".repeat(Math.max(0, width - terminalWidth(text)));
  return right ? padding + text : text + padding;
}
function pair(label: string, value: string, width: number, t: TuiTheme): string {
  const labelWidth = Math.min(18, Math.max(9, Math.floor(width * .3)));
  return t.muted(cell(label, labelWidth)) + "  " + value;
}

export function sessionUsageBlocks(snapshot: CostSnapshot, width: number, t: TuiTheme, partial: boolean): UsageBlock[] {
  const total = Math.max(1, snapshot.totalProviderTokens);
  const metric = (label: string, value: string) => pair(label, t.bold(value), width, t);
  const summary = [
    metric(tr("Token cumulativi", "Cumulative tokens"), (partial ? "≥ " : "") + formatTokenCount(snapshot.totalProviderTokens)),
    metric(tr("Chiamate", "Calls"), String(snapshot.totalTurns)),
    metric(tr("Costo sessione", "Session cost"), snapshot.anyPriced ? usageDollars(snapshot.totalCost) : tr("Non disponibile", "Unavailable")),
  ];
  if (partial) summary.push(t.yellow(tr("Conteggio parziale: totale minimo noto.", "Partial counts: known minimum total.")));
  const nameWidth = width >= 60 ? 16 : 12;
  const countWidth = Math.max(8, String(formatTokenCount(snapshot.totalProviderTokens)).length);
  const meterWidth = Math.max(0, Math.min(24, width - nameWidth - countWidth - 13));
  const header = cell(tr("Tipo", "Type"), nameWidth) + "  " + cell("Token", countWidth, true) + "  " + cell("%", 5, true);
  const rows = [t.dim(header)];
  for (const [label, count, paint] of [
    [tr("Input nuovo", "New input"), snapshot.totalInputTokens, blue],
    [tr("Cache letta", "Cache read"), snapshot.totalCacheReadTokens, green],
    [tr("Cache scritta", "Cache write"), snapshot.totalCacheWriteTokens, purple],
    ["Output", snapshot.totalOutputTokens, pink],
  ] as const) {
    rows.push(paint(cell(label, nameWidth)) + "  " + t.silver(cell(formatTokenCount(count), countWidth, true))
      + "  " + t.muted(cell(`${Math.round(count / total * 100)}%`, 5, true))
      + (meterWidth >= 6 ? "  " + usageMeter(count / total, meterWidth, paint, t) : ""));
  }
  return [
    { title: tr("Riepilogo della sessione", "Session overview"), rows: summary },
    { title: tr("Distribuzione dei token", "Token breakdown"), rows },
    { title: tr("Come leggere i consumi", "Understanding usage"), rows: [
      t.dim(tr("Somma delle chiamate della chat, inclusi input ripetuti e cache.", "Sum of the chat's calls, including repeated input and cache.")),
      t.dim(tr("Le quote dei provider sono condivise con le altre sessioni.", "Provider quotas are shared with other sessions.")),
    ] },
  ];
}

function resetText(resetAt: number | undefined, now: number): string {
  if (resetAt === undefined) return "—";
  if (resetAt <= now) return tr("In attesa", "Pending");
  const minutes = Math.ceil((resetAt - now) / 60_000);
  if (minutes >= 1440) return `${Math.floor(minutes / 1440)}${tr("g", "d")} ${Math.floor(minutes % 1440 / 60)}h`;
  return minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes}m`;
}
function quotaRow(window: PlanLimitWindow, width: number, t: TuiTheme, now: number): string[] {
  const fraction = window.status === "rejected" ? 0 : window.utilization !== undefined ? 1 - window.utilization
    : window.remaining !== undefined && window.limit ? window.remaining / window.limit : undefined;
  const label = window.id === "5h" ? tr("5 ore", "5 hours") : window.id === "7d" ? tr("7 giorni", "7 days") : oneLine(window.label);
  const paint = window.status === "rejected" ? t.yellow : window.id === "5h" ? pink : window.id === "7d" ? green : blue;
  const value = fraction !== undefined ? `${Math.round(Math.max(0, Math.min(1, fraction)) * 100)}%`
    : window.remaining !== undefined ? `${formatTokenCount(window.remaining)} ${window.unit ?? ""}` : "—";
  const status = window.status === "rejected" ? tr("Limite raggiunto", "Limit reached") : "";
  const labelWidth = Math.min(18, Math.max(10, Math.floor(width * .22)));
  const reset = resetText(window.resetAt, now);
  if (width < 55) return [paint(cell(label, labelWidth)) + " " + t.bold(value),
    t.dim(`  Reset ${reset}`) + (status ? " · " + t.yellow(status) : "")];
  const meterWidth = Math.min(20, Math.max(6, width - labelWidth - 35));
  return [paint(cell(label, labelWidth)) + "  " + cell(paint(value), 8, true) + "  "
    + (fraction === undefined ? t.dark("·".repeat(meterWidth)) : usageMeter(fraction, meterWidth, paint, t))
    + t.dim("  " + cell(reset, 11, true)) + (status ? "  " + t.yellow(status) : "")];
}

export function providerUsageBlocks(providers: readonly { id: string; label?: string }[], limitsMap: ReadonlyMap<string, PlanLimits> | undefined,
  wallet: RouterWallet | undefined, loading: boolean, width: number, t: TuiTheme, now = Date.now()): UsageBlock[] {
  return providers.map(provider => {
    const limits = limitsMap?.get(provider.id);
    const rows: string[] = [];
    if (provider.id === "openrouter") {
      if (loading) rows.push(t.dim(tr("Aggiornamento crediti…", "Refreshing credits…")));
      if (wallet) {
        const credits = wallet.credits;
        rows.push(pair(tr("Saldo account", "Account balance"), numeric(credits?.["total_credits"]) && numeric(credits?.["total_usage"])
          ? green(usageDollars(credits["total_credits"] - credits["total_usage"])) : t.yellow(wallet.creditsError ?? tr("Non disponibile", "Unavailable")), width, t));
        if (wallet.key) {
          rows.push(pair(tr("Spesa chiave", "Key spend"), t.silver(usageDollars(wallet.key["usage"])), width, t));
          rows.push(pair(tr("Residuo chiave", "Key remaining"), t.silver(wallet.key["limit_remaining"] === null ? tr("Senza limite", "Unlimited") : usageDollars(wallet.key["limit_remaining"])), width, t));
          rows.push(pair(tr("Oggi / 7g / mese", "Today / 7d / month"), t.muted([wallet.key["usage_daily"], wallet.key["usage_weekly"], wallet.key["usage_monthly"]].map(usageDollars).join(" / ")), width, t));
        } else rows.push(pair(tr("Spesa chiave", "Key spend"), t.yellow(wallet.keyError ?? tr("Non disponibile", "Unavailable")), width, t));
      }
    }
    if (limits?.windows.length) {
      if (width >= 55) {
        const labelWidth = Math.min(18, Math.max(10, Math.floor(width * .22)));
        const meterWidth = Math.min(20, Math.max(6, width - labelWidth - 35));
        rows.push(t.dim(cell(tr("Finestra", "Window"), labelWidth) + "  " + cell(tr("Residuo", "Left"), 8, true)
          + "  " + " ".repeat(meterWidth) + "  " + cell("Reset", 11, true)));
      }
      for (const window of limits.windows) rows.push(...quotaRow(window, width, t, now));
      const outdated = now - limits.capturedAt > 300_000 || limits.windows.some(window => window.resetAt !== undefined && window.resetAt <= now);
      rows.push((outdated ? t.yellow : t.dim)(tr("Aggiornato ", "Updated ") + new Date(limits.capturedAt).toLocaleTimeString()
        + (outdated ? tr(" · dato non recente", " · outdated") : "")));
    } else if (provider.id !== "openrouter") rows.push(t.dim(provider.id === "lmstudio" || provider.id === "ollama"
      ? tr("Esecuzione locale · nessuna quota account esposta.", "Local runtime · no account quota exposed.")
      : tr("Quota non comunicata dal provider.", "Quota not reported by the provider.")));
    return { title: oneLine(provider.label || provider.id), rows };
  });
}

export function modelUsageBlocks(snapshot: CostSnapshot, width: number, t: TuiTheme): UsageBlock[] {
  if (!snapshot.perModel.length) return [{ title: tr("Modelli", "Models"), rows: [t.dim(tr("Nessuna chiamata registrata in questa sessione.", "No calls recorded in this session."))] }];
  return snapshot.perModel.map(model => {
    const tokens = promptTokens(model) + model.outputTokens;
    return { title: oneLine(model.modelId), rows: [
      pair("Token", t.silver(formatTokenCount(tokens)), width, t),
      pair(tr("Chiamate / costo", "Calls / cost"), t.muted(`${model.turns} / ${model.priced ? usageDollars(model.cost) : "—"}`), width, t),
      usageMeter(tokens / Math.max(1, snapshot.totalProviderTokens), Math.min(32, width - 8), blue, t)
        + t.dim(`  ${Math.round(tokens / Math.max(1, snapshot.totalProviderTokens) * 100)}%`),
    ] };
  });
}

export function filterUsageBlocks(blocks: readonly UsageBlock[], query: string): readonly UsageBlock[] {
  const words = query.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
  return words.length ? blocks.filter(block => {
    const text = plainText([block.title, ...block.rows].join(" ")).toLocaleLowerCase();
    return words.every(word => text.includes(word));
  }) : blocks;
}
