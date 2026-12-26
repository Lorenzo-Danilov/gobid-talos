import { basename, dirname } from "node:path";
import { CliArgumentError } from "../core/cli-args.js";
import { homeDirFromEnv } from "../core/env-paths.js";
import { sessionSources } from "../core/session-directory.js";
import type { SessionUsageRecord } from "../core/session-usage.js";
import { LOCAL_PROVIDER_IDS } from "../providers/catalog.js";
import { loadModelRegistry } from "../providers/model-registry.js";
import type { CliCommandContext } from "./cli-subcommands.js";
import { cliTable, wantsHelp } from "./cli-table.js";
import { formatCost, formatTokenCount, promptTokens, type CostEstimate } from "./cost-tracker.js";
import { isSubscription } from "./session-usage.js";
import { readUsageHistory } from "./usage-history.js";

const DAY_MS = 86_400_000;

export interface UsageTotal {
  readonly calls: number;
  readonly inputTokens: number;
  readonly cachedTokens: number;
  readonly outputTokens: number;
  readonly costUsd: number | null;
  readonly callsWithoutPrice: number;
  readonly subscriptionCalls: number;
}

interface StatsRequest { readonly json: boolean; readonly days?: number; readonly folder?: string }
type Estimate = (model: string, input: number, output: number) => CostEstimate;

const EMPTY: UsageTotal = { calls: 0, inputTokens: 0, cachedTokens: 0, outputTokens: 0, costUsd: null, callsWithoutPrice: 0, subscriptionCalls: 0 };

function parseRequest(argv: readonly string[]): StatsRequest {
  let request: StatsRequest = { json: false };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i]!;
    if (flag === "--json") { request = { ...request, json: true }; continue; }
    if (flag !== "--days" && flag !== "-C" && flag !== "--cwd") throw new CliArgumentError("opzione sconosciuta: {name}", "unknown option: {name}", { name: flag });
    const value = argv[++i];
    if (!value || value.startsWith("-")) throw new CliArgumentError("{flag} richiede un valore", "{flag} needs a value", { flag });
    if (flag !== "--days") { request = { ...request, folder: value }; continue; }
    const days = Number(value);
    if (!Number.isSafeInteger(days) || days < 1) throw new CliArgumentError("{flag} richiede un numero maggiore di zero", "{flag} needs a number greater than zero", { flag });
    request = { ...request, days };
  }
  return request;
}

export function addUsage(total: UsageTotal, record: SessionUsageRecord, estimate: Estimate): UsageTotal {
  const usage = record.usage;
  if (!usage) return total;
  const subscription = isSubscription(record.providerId), reported = usage.costUsd !== undefined && Number.isFinite(usage.costUsd) && usage.costUsd >= 0 ? usage.costUsd : undefined;
  const listed = subscription || reported !== undefined ? undefined : estimate(record.model, promptTokens(usage), usage.outputTokens);
  const cost = subscription ? undefined : LOCAL_PROVIDER_IDS.has(record.providerId) ? 0 : reported ?? (listed?.known ? listed.totalCost : undefined);
  return {
    calls: total.calls + 1,
    inputTokens: total.inputTokens + usage.inputTokens,
    cachedTokens: total.cachedTokens + (usage.cacheReadTokens ?? 0) + (usage.cacheWriteTokens ?? 0),
    outputTokens: total.outputTokens + usage.outputTokens,
    costUsd: cost === undefined ? total.costUsd : (total.costUsd ?? 0) + cost,
    callsWithoutPrice: total.callsWithoutPrice + (cost === undefined && !subscription ? 1 : 0),
    subscriptionCalls: total.subscriptionCalls + (subscription ? 1 : 0),
  };
}

export async function runStatsCommand(argv: readonly string[], context: CliCommandContext, estimator?: Estimate): Promise<number> {
  const { tr, write, env, cwd } = context;
  if (wantsHelp(argv)) {
    write(tr("Uso: talos stats [--json] [--days <N>] [-C <cartella>]\nMostra i consumi e i costi delle chat salvate, per modello e per progetto. Con --days solo gli ultimi N giorni, con -C un solo progetto, con --json i dati per gli script.", "Usage: talos stats [--json] [--days <N>] [-C <folder>]\nShows the usage and cost of the saved chats, by model and by project. With --days only the last N days, with -C a single project, with --json the data for scripts."));
    return 0;
  }
  const request = parseRequest(argv), since = request.days ? Date.now() - request.days * DAY_MS : 0;
  let registry: Awaited<ReturnType<typeof loadModelRegistry>> | undefined;
  if (!estimator) registry = await loadModelRegistry(env);
  const estimate: Estimate = estimator ?? ((model, input, output) => registry!.estimateCost(model, input, output));
  const models = new Map<string, UsageTotal>(), projects = new Map<string, UsageTotal>(), seen = new Set<string>();
  let total = EMPTY, incomplete = false;
  for (const source of sessionSources({ cwd, env, ...(request.folder !== undefined ? { folder: request.folder } : {}) })) {
    const project = source.cwd ?? basename(dirname(source.dir));
    const history = await readUsageHistory(source.dir, undefined, undefined, record => {
      if (record.at < since || seen.has(record.id)) return;
      seen.add(record.id);
      models.set(record.model, addUsage(models.get(record.model) ?? EMPTY, record, estimate));
      projects.set(project, addUsage(projects.get(project) ?? EMPTY, record, estimate));
      total = addUsage(total, record, estimate);
    });
    incomplete ||= history.incomplete || history.missing > 0;
  }
  const sorted = (totals: ReadonlyMap<string, UsageTotal>) => [...totals].sort((a, b) => (b[1].costUsd ?? 0) - (a[1].costUsd ?? 0) || b[1].inputTokens + b[1].outputTokens - a[1].inputTokens - a[1].outputTokens);
  if (request.json) {
    write(JSON.stringify({ days: request.days ?? null, incomplete, total, models: sorted(models).map(([model, usage]) => ({ model, ...usage })), projects: sorted(projects).map(([folder, usage]) => ({ project: folder, ...usage })) }, null, 2));
    return 0;
  }
  if (!total.calls) { write(tr("Nessun consumo registrato.", "No usage recorded.")); return 0; }
  const home = homeDirFromEnv(env), short = (folder: string) => folder === home || folder.startsWith(home + "/") ? "~" + folder.slice(home.length) : folder;
  const cost = (usage: UsageTotal): string => usage.costUsd === null ? (usage.callsWithoutPrice ? tr("non noto", "not known") : tr("abbonamento", "subscription")) : formatCost(usage.costUsd) + (usage.callsWithoutPrice ? "+" : "");
  const row = (name: string, usage: UsageTotal): readonly string[] => [name, formatTokenCount(usage.calls), formatTokenCount(usage.inputTokens), formatTokenCount(usage.cachedTokens), formatTokenCount(usage.outputTokens), cost(usage)];
  const head = (name: string): readonly string[] => [name, tr("Chiamate", "Calls"), tr("Ingresso", "Input"), "Cache", tr("Uscita", "Output"), tr("Costo", "Cost")];
  const lines = [...cliTable([head(tr("Modello", "Model")), ...sorted(models).map(([name, usage]) => row(name, usage)), row(tr("Totale", "Total"), total)], context.columns), "",
    ...cliTable([head(tr("Progetto", "Project")), ...sorted(projects).map(([name, usage]) => row(short(name), usage))], context.columns), "",
    tr("I costi sono stime dal listino, tranne quelli comunicati dal fornitore.", "Costs are estimates from list prices, except those reported by the provider."),
    ...(total.costUsd !== null && total.callsWithoutPrice ? [tr("Il segno + indica chiamate senza prezzo noto, non comprese nel costo.", "The + sign marks calls without a known price, left out of the cost.")] : []),
    ...(incomplete ? [tr("Storico parziale: sono mostrati i consumi noti.", "Partial history: showing known usage.")] : [])];
  write(lines.join("\n"));
  return 0;
}
