import { CliArgumentError } from "../core/cli-args.js";
import { applyStoredCredentials } from "../core/credentials.js";
import { permittedModel } from "../core/managed-policy.js";
import { applyNetworkSettings } from "../core/network.js";
import { offlineMode } from "../core/offline.js";
import { cachedModelCatalog, loadModelsDev } from "../providers/models-dev.js";
import { defaultRegistry, type ProviderRegistry } from "../providers/registry.js";
import { cliTable, wantsHelp } from "./cli-table.js";
import type { CliCommandContext } from "./cli-subcommands.js";

const DISCOVERY_MS = 8000;

export interface ListedModel {
  readonly model: string;
  readonly name: string | null;
  readonly context: number | null;
  readonly inputPrice: number | null;
  readonly outputPrice: number | null;
}

export function listedModels(providers: ProviderRegistry, env: NodeJS.ProcessEnv, search: string): readonly ListedModel[] {
  const catalog = cachedModelCatalog(env), terms = search.toLowerCase().split(/\s+/).filter(Boolean), seen = new Set<string>();
  return providers.list().flatMap(provider => provider.models.map(id => `${provider.id}/${id}`)).flatMap(model => {
    if (seen.has(model) || !permittedModel(env, model)) return [];
    seen.add(model);
    const known = catalog.get(model), haystack = `${model} ${known?.name ?? ""}`.toLowerCase();
    if (!terms.every(term => haystack.includes(term))) return [];
    return [{ model, name: known?.name ?? null, context: known?.context ?? null, inputPrice: known?.cost["input"] ?? null, outputPrice: known?.cost["output"] ?? null }];
  });
}

const thousands = (value: number | null): string => value === null ? "-" : value >= 1_000_000 ? `${Math.round(value / 100_000) / 10}M` : `${Math.round(value / 1000)}k`;
const price = (value: number | null): string => value === null ? "-" : `$${value}`;

export async function runModelsCommand(argv: readonly string[], context: CliCommandContext, makeRegistry: typeof defaultRegistry = defaultRegistry): Promise<number> {
  const { tr, write } = context;
  if (wantsHelp(argv)) {
    write(tr("Uso: talos models [testo] [--json]\nElenca i modelli che puoi usare ora, con finestra e prezzo per milione di token. Con un testo mostra solo quelli che lo contengono, con --json un elenco per gli script.", "Usage: talos models [text] [--json]\nLists the models you can use now, with their window and price per million tokens. With a text it shows only those that contain it, with --json a list for scripts."));
    return 0;
  }
  const unknown = argv.find(word => word.startsWith("-") && word !== "--json");
  if (unknown) throw new CliArgumentError("opzione sconosciuta: {name}", "unknown option: {name}", { name: unknown });
  const env = applyStoredCredentials(context.env);
  applyNetworkSettings(env);
  const providers = makeRegistry(env);
  if (!providers.has()) { context.warn(tr("Nessun fornitore collegato: usa talos auth login.", "No provider connected: use talos auth login.")); return 1; }
  await Promise.all([loadModelsDev(env), providers.refreshModels({ signal: AbortSignal.timeout(DISCOVERY_MS), localOnly: offlineMode(env) }).catch(() => {})]);
  const search = argv.filter(word => word !== "--json").join(" "), models = listedModels(providers, env, search);
  if (argv.includes("--json")) { write(JSON.stringify(models, null, 2)); return 0; }
  if (!models.length) { write(tr("Nessun modello trovato.", "No models found.")); return 1; }
  write(cliTable([[tr("Modello", "Model"), tr("Finestra", "Window"), tr("Ingresso", "Input"), tr("Uscita", "Output")],
    ...models.map(item => [item.model, thousands(item.context), price(item.inputPrice), price(item.outputPrice)])], context.columns).join("\n"));
  return 0;
}
