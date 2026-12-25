import { type LimitKind, type LimitStatus } from "../core/run-limits.js";
import type { RunBudget } from "../core/run-budget.js";
import { getLanguage, tr } from "../tui/i18n.js";
import type { RpcAsk } from "./user-ask.js";

export interface LimitsPanelHost {
  readonly ask: RpcAsk;
  readonly say: (text: string) => void;
  readonly signal: AbortSignal;
  readonly budget?: RunBudget;
}

const PRESETS: Readonly<Record<LimitKind, readonly number[]>> = {
  costUsd: [0.5, 1, 2, 5, 10, 25],
  tokens: [100_000, 250_000, 500_000, 1_000_000, 5_000_000],
  turns: [5, 10, 25, 50, 100],
};
const WORDS: Readonly<Record<string, LimitKind>> = { cost: "costUsd", spesa: "costUsd", costusd: "costUsd", tokens: "tokens", token: "tokens", turns: "turns", turni: "turns" };
const NONE: ReadonlySet<string> = new Set(["off", "none", "no", "0"]);

function limitName(kind: LimitKind): string {
  if (kind === "costUsd") return tr("Spesa", "Spending");
  return kind === "tokens" ? tr("Token", "Tokens") : tr("Turni", "Turns");
}

function amount(kind: LimitKind, value: number): string {
  const digits = kind === "costUsd" ? { minimumFractionDigits: 2, maximumFractionDigits: value > 0 && value < 0.1 ? 4 : 2 } : { maximumFractionDigits: 0 };
  return (kind === "costUsd" ? "$" : "") + value.toLocaleString(getLanguage(), digits);
}

export function limitLine({ kind, used, limit, remaining, company }: LimitStatus): string {
  const name = limitName(kind);
  if (limit === undefined || remaining === undefined) return tr("{name}: nessun tetto", "{name}: no limit", { name });
  const line = tr("{name}: restano {left} su {limit}, usati {used}", "{name}: {left} left of {limit}, {used} used", { name, left: amount(kind, remaining), limit: amount(kind, limit), used: amount(kind, used) });
  return company === limit ? tr("{line} (massimo deciso dall'azienda)", "{line} (company maximum)", { line }) : line;
}

export function limitsText(budget: RunBudget): string {
  const lines = budget.status().map(status => `- ${limitLine(status)}`);
  return [...lines, "", tr("Il conteggio riparte a ogni tua richiesta. I tetti valgono anche per le altre chat e per il terminale.", "The count restarts with each of your requests. Limits also apply to other chats and to the terminal.")].join("\n");
}

const MONEY = /^\$?(\d+(?:[.,]\d{1,2})?|0?\.\d{1,4})$/;
const WHOLE = /^(?:\d+|\d{1,3}(?:[.,_]\d{3})+)$/;

function typedAmount(kind: LimitKind, text: string): number | null | undefined {
  if (NONE.has(text.toLowerCase())) return null;
  if (kind !== "costUsd") return WHOLE.test(text) ? Number(text.replace(/[.,_]/g, "")) : undefined;
  const money = MONEY.exec(text)?.[1];
  return money === undefined ? undefined : Number(money.replace(",", "."));
}

async function askAmount(kind: LimitKind, status: LimitStatus | undefined, host: LimitsPanelHost): Promise<number | null | undefined> {
  const offered = PRESETS[kind].filter(value => status?.company === undefined || value <= status.company);
  const none = status?.company === undefined ? tr("Nessun tetto", "No limit") : tr("Solo il massimo dell'azienda", "Company maximum only");
  const labels = [none, ...offered.map(value => amount(kind, value))];
  const picked = await host.ask(tr("Tetto · {name}", "Limit · {name}", { name: limitName(kind) }), labels, host.signal);
  if (!picked) return undefined;
  const at = labels.indexOf(picked);
  return at < 0 ? typedAmount(kind, picked.trim()) : at === 0 ? null : offered[at - 1];
}

export async function runLimitsPanel(args: string, host: LimitsPanelHost): Promise<void> {
  const { budget } = host;
  if (!budget) return host.say(tr("I tetti non si possono cambiare in questa sessione.", "Limits can't be changed in this session."));
  const [word = "", typed = ""] = args.trim().split(/\s+/);
  let kind = WORDS[word.toLowerCase()];
  if (word && !kind) return host.say(tr("Scrivi /limits cost 5, /limits tokens 500000 oppure /limits turns 20; con off togli il tetto.", "Type /limits cost 5, /limits tokens 500000 or /limits turns 20; off removes the limit."));
  if (!kind) {
    const statuses = budget.status(), labels = statuses.map(limitLine);
    const picked = await host.ask(tr("Tetti per ogni richiesta", "Limits for each request"), labels, host.signal);
    const chosen = picked ? statuses[labels.indexOf(picked)]?.kind : undefined;
    if (!chosen) return host.say(limitsText(budget));
    kind = chosen;
  }
  const status = budget.status().find(entry => entry.kind === kind);
  const value = typed ? typedAmount(kind, typed) : await askAmount(kind, status, host);
  if (value === undefined) return host.say(typed ? tr("{typed} non è un numero.", "{typed} is not a number.", { typed }) : limitsText(budget));
  await budget.change(kind, value);
  host.say(limitsText(budget));
}
