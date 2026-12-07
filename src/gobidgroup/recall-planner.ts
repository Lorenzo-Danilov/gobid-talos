import type { MemoryDomain } from "./memory-store.js";
import { tokenize } from "./lexical-search.js";

export interface RecallPlan {
  readonly needed: boolean;
  readonly domains: readonly MemoryDomain[];
  readonly query: string;
  readonly budgetTokens: number;
  readonly minScore: number;
  readonly reason: string;
}

const PAST_MARKERS: readonly RegExp[] = [
  /\bcontinu[ai]\b/i,
  /\bripren[dt]/i,
  /\bdove\s+eravamo\b/i,
  /\bcom['e]?\s+rimast/i,
  /\bstato\s+(?:attuale|corrente|precedente)\b/i,
  /\bla\s+volta\s+(?:scorsa|precedente)\b/i,
  /\bgia['\s]/i,
  /\bprecedent/i,
  /\bavevamo\b/i,
  /\bricord/i,
  /\bdecis(?:o|ione|i)\b/i,
  /\bwhere\s+we\s+left\b/i,
  /\bprevious(?:ly)?\b/i,
  /\blast\s+time\b/i,
  /\bremember\b/i,
  /\bresume\b/i,
  /\bso\s+far\b/i,
];

const DOMAIN_HINTS: readonly { readonly re: RegExp; readonly domain: MemoryDomain }[] = [
  { re: /\bdecis|decid|scelt|choice|decision/i, domain: "decisions" },
  { re: /\bnota|note|appunt|dossier/i, domain: "notes" },
  { re: /\basset|file|immagin|screenshot|image|document/i, domain: "assets" },
  { re: /\btask|stanz|castell|piano|plan|room|step/i, domain: "plan" },
  { re: /\bvassall|kingdom|regno|team/i, domain: "kingdom" },
  { re: /\bstanz|frontier|room|memoria|recall/i, domain: "rooms" },
];

const DEFAULT_DOMAINS: readonly MemoryDomain[] = ["plan", "decisions", "notes", "rooms", "assets"];

export interface PlanRecallInput {
  readonly userText: string;
  readonly recallBudget?: number;
  readonly forceRecall?: boolean;
}

export function planRecall(input: PlanRecallInput): RecallPlan {
  const text = input.userText ?? "";
  const budget = input.recallBudget && input.recallBudget > 0 ? input.recallBudget : 800;

  const dependsOnPast = input.forceRecall === true || PAST_MARKERS.some((re) => re.test(text));
  if (!dependsOnPast) {
    return {
      needed: false,
      domains: [],
      query: "",
      budgetTokens: 0,
      minScore: 0,
      reason: "richiesta autoconclusiva: nessun riferimento al passato",
    };
  }

  const hinted = DOMAIN_HINTS.filter((h) => h.re.test(text)).map((h) => h.domain);
  const domains = hinted.length ? unique([...hinted, "decisions"]) : DEFAULT_DOMAINS;

  const queryTokens = tokenize(text).slice(0, 12);
  const query = queryTokens.length ? queryTokens.join(" ") : text.trim().slice(0, 120);

  return {
    needed: true,
    domains,
    query,
    budgetTokens: budget,
    minScore: 0.01,
    reason: "la richiesta dipende dal passato: recupero mirato prima di rispondere",
  };
}

export function formatRecallPlan(plan: RecallPlan): string {
  if (!plan.needed) return "";
  return [
    "INDICE",
    "1 = recall_plan",
    "",
    "DEFINIZIONI",
    `@recall[domini]: ${plan.domains.join(", ")}`,
    `@recall[query]: "${plan.query}"`,
    `@recall[budget]: ${plan.budgetTokens} token`,
    `@recall[soglia]: ${plan.minScore}`,
    `@recall[motivo]: "${plan.reason}"`,
    "",
    "OUTPUT: esegui recall sui domini indicati con questa query PRIMA di rispondere; non ricostruire a memoria.",
  ].join("\n");
}

function unique<T>(values: readonly T[]): readonly T[] {
  return [...new Set(values)];
}

export const RECALL_FIRST_POLICY = [
  "INDICE",
  "1 = policy_recall",
  "",
  "DEFINIZIONI",
  "@policy[recall_prima]: se la risposta dipende da fatti passati NON presenti negli Evidence Slots, non ricostruire a memoria",
  "@policy[azione]: usa recall <id|query> oppure dichiara esplicitamente che serve recupero",
  "",
  "RELAZIONI",
  "@R: @policy[recall_prima] -> risposta_grounded  [ prove prima di affermazioni ]",
  "",
  "OUTPUT: niente allucinazioni sul passato; recall o dichiarazione di memoria insufficiente.",
].join("\n");
