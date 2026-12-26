import { titleModelName } from "../core/title-model.js";
import { tr } from "./i18n.js";

export interface ModelSettingChoice { readonly key: string; readonly label: string; readonly detail: string; readonly value: string }

export interface ModelSettingsHost {
  readonly env: NodeJS.ProcessEnv;
  readonly fullName: (model: string) => string | undefined;
  readonly save: (patch: { readonly titleModel?: string }) => boolean;
  readonly notify: (message: string, error?: boolean) => void;
  readonly pick?: (title: string, current: string, first: ModelSettingChoice) => Promise<string | null>;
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
  const chosen = written || await host.pick!(tr("Modello per i titoli", "Title model"), current ?? "off", { key: "off", value: "off",
    label: tr("Quello della chat", "The chat model"), detail: tr("Nessun modello a parte per i titoli", "No separate model for titles") });
  if (chosen === null) return;
  if (/^(?:off|none|no)$/i.test(chosen)) { stored(host, host.save({ titleModel: "" }), tr("I titoli li scrive il modello della chat", "The chat model writes the titles")); return; }
  const model = host.fullName(chosen);
  if (!model) { host.notify(tr("Modello non disponibile: {model}", "Model not available: {model}", { model: chosen }), true); return; }
  stored(host, host.save({ titleModel: model }), tr("I titoli li scrive {model}", "{model} writes the titles", { model }));
}

export async function runModelSetting(args: string, host: ModelSettingsHost): Promise<boolean> {
  const [word = "", ...rest] = args.trim().split(/\s+/), value = rest.join(" ");
  if (word === "title") { await chooseTitleModel(value, host); return true; }
  return false;
}
