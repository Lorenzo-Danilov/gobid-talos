import type { Harness } from "../core/bootstrap.js";
import { marketplaceEntries } from "../plugins/marketplaces.js";
import { relevantPlugins, sessionSignals, takeSuggestion, type RelevantPlugin } from "../plugins/relevance.js";
import { installedPlugins } from "../plugins/store.js";
import { tr } from "./i18n.js";
import { plainText } from "./terminal-text.js";

type Suggestion = RelevantPlugin<ReturnType<typeof marketplaceEntries>[number]>;
type SuggestionHarness = Pick<Harness, "env"> & { readonly config: Pick<Harness["config"], "cwd">; readonly session: Pick<Harness["session"], "history"> };

export function suggestedPlugins({ env, config, session }: SuggestionHarness): readonly Suggestion[] {
  if (/^(?:0|off|false|no)$/i.test(env["TALOS_PLUGIN_SUGGESTIONS"] ?? "")) return [];
  try {
    const installed = new Set(installedPlugins(env).map(plugin => plugin.name));
    const entries = marketplaceEntries(env).filter(entry => entry.relevance !== undefined && !installed.has(entry.label));
    return entries.length ? relevantPlugins(entries, sessionSignals(session.history(), config.cwd)) : [];
  } catch { return []; }
}

export function suggestionReason({ reason }: Pick<Suggestion, "reason">): string {
  return reason === "folder" ? tr("adatto a questa cartella", "fits this folder") : reason === "command" ? tr("adatto ai comandi usati", "fits the commands used")
    : reason === "host" ? tr("adatto ai siti usati", "fits the sites used") : reason === "file" ? tr("adatto ai file aperti", "fits the open files") : tr("adatto alle librerie del progetto", "fits the project's libraries");
}

export function pluginSuggestionNotice(harness: SuggestionHarness, now?: number): string | undefined {
  const found = suggestedPlugins(harness).find(({ entry }) => takeSuggestion(harness.env, `${entry.label}@${entry.marketplace}`, now));
  return found && tr("Lavori con {topic}? Il plugin {name} può aiutarti: /plugins", "Working with {topic}? The {name} plugin can help: /plugins", { topic: plainText(found.topic), name: plainText(found.entry.label) });
}
