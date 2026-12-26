import { hiddenModelRules, withModelHidden } from "../core/hidden-models.js";
import { titleModelName } from "../core/title-model.js";
import { tr } from "./i18n.js";

export interface ModelSettingChoice { readonly key: string; readonly label: string; readonly detail: string; readonly value: string }

export interface ModelSettingsHost {
  readonly env: NodeJS.ProcessEnv;
  readonly fullName: (model: string) => string | undefined;
  readonly providers: () => readonly { readonly id: string; readonly label?: string }[];
  readonly save: (patch: { readonly titleModel?: string; readonly hiddenModels?: readonly string[] }) => boolean;
  readonly notify: (message: string, error?: boolean) => void;
  readonly pick?: (title: string, current: string, first: readonly ModelSettingChoice[], withModels: boolean) => Promise<string | null>;
}

function stored(host: ModelSettingsHost, saved: boolean, message: string): void {
  if (saved) host.notify(message);
  else host.notify(tr("Impostazione non salvata nella configurazione globale.", "Setting was not saved to global configuration."), true);
}

async function chooseTitleModel(written: string, host: ModelSettingsHost): Promise<void> {
  const current = titleModelName(host.env);
  if (host.env["TALOS_TITLE_MODEL"] !== undefined && written !== "status") {
    host.notify(tr("Il modello dei titoli è deciso da TALOS_TITLE_MODEL", "TALOS_TITLE_MODEL decides the title model"), true); return;
  }
  if (written === "status" || !written && !host.pick) {
    host.notify(current ? tr("I titoli li scrive {model} · /model title off per usare quello della chat", "{model} writes the titles · /model title off to use the chat model", { model: current })
      : tr("I titoli li scrive il modello della chat · /model title servizio/modello per cambiarlo", "The chat model writes the titles · /model title provider/model to change it"));
    return;
  }
  const chosen = written || await host.pick!(tr("Modello per i titoli", "Title model"), current ?? "off", [{ key: "off", value: "off",
    label: tr("Quello della chat", "The chat model"), detail: tr("Nessun modello a parte per i titoli", "No separate model for titles") }], true);
  if (chosen === null) return;
  if (/^(?:off|none|no)$/i.test(chosen)) { stored(host, host.save({ titleModel: "" }), tr("I titoli li scrive il modello della chat", "The chat model writes the titles")); return; }
  const model = host.fullName(chosen);
  if (!model) { host.notify(tr("Modello non disponibile: {model}", "Model not available: {model}", { model: chosen }), true); return; }
  stored(host, host.save({ titleModel: model }), tr("I titoli li scrive {model}", "{model} writes the titles", { model }));
}

const plainChoice = (value: string, label = value, detail = ""): ModelSettingChoice => ({ key: value, value, label, detail });

async function hideModels(written: string, host: ModelSettingsHost): Promise<void> {
  const chosen = written || await host.pick?.(tr("Nascondi dagli elenchi", "Hide from the lists"), "",
    host.providers().map(({ id, label }) => plainChoice(id, label ?? id, tr("Tutto il servizio", "The whole service"))), true);
  if (!chosen) return host.pick && !written ? undefined : listHidden(host);
  const rule = chosen.includes("*") || host.providers().some(({ id }) => id === chosen) ? chosen : host.fullName(chosen);
  if (!rule) { host.notify(tr("Modello o servizio sconosciuto: {name}", "Unknown model or service: {name}", { name: chosen }), true); return; }
  stored(host, host.save({ hiddenModels: withModelHidden(hiddenModelRules(host.env), rule) }),
    tr("Nascosto dagli elenchi: {name}. Si può ancora usare scrivendo il nome intero dopo /model", "Hidden from the lists: {name}. You can still use it by typing the full name after /model", { name: rule }));
}

async function showModels(written: string, host: ModelSettingsHost): Promise<void> {
  const rules = hiddenModelRules(host.env);
  if (!rules.length || !written && !host.pick) { listHidden(host); return; }
  const chosen = written || await host.pick!(tr("Mostra di nuovo", "Show again"), "", [plainChoice("all", tr("Tutti", "All")), ...rules.map(rule => plainChoice(rule))], false);
  if (!chosen) return;
  const rule = rules.includes(chosen) ? chosen : host.fullName(chosen);
  if (chosen !== "all" && !rules.includes(rule ?? "")) { host.notify(tr("{name} non è fra i nascosti", "{name} is not hidden", { name: chosen }), true); return; }
  stored(host, host.save({ hiddenModels: chosen === "all" ? [] : rules.filter(item => item !== rule) }), tr("Di nuovo negli elenchi: {name}", "Back in the lists: {name}", { name: chosen === "all" ? rules.join(", ") : rule! }));
}

function listHidden(host: ModelSettingsHost): void {
  const rules = hiddenModelRules(host.env);
  host.notify(rules.length ? tr("Nascosti: {names} · /model show per mostrarli di nuovo", "Hidden: {names} · /model show to bring them back", { names: rules.join(", ") })
    : tr("Nessun modello nascosto · /model hide servizio/modello per nasconderne uno", "No hidden models · /model hide provider/model to hide one"));
}

export async function runModelSetting(args: string, host: ModelSettingsHost): Promise<boolean> {
  const [word = "", ...rest] = args.trim().split(/\s+/), value = rest.join(" ");
  if (word === "title") { await chooseTitleModel(value, host); return true; }
  if (word === "hide") { await hideModels(value, host); return true; }
  if (word === "show") { await showModels(value, host); return true; }
  if (word === "hidden") { listHidden(host); return true; }
  return false;
}
