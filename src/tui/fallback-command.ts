import { fallbackNames, MAX_FALLBACK_MODELS } from "../core/model-fallback.js";
import { tr } from "./i18n.js";

export interface FallbackChoice { readonly key: string; readonly label: string; readonly detail: string; readonly value: string }

interface FallbackCommandHost {
  readonly mainModel: string;
  readonly current: string;
  readonly fullName: (model: string) => string | undefined;
  readonly save: (value: string) => void;
  readonly notify: (message: string, error?: boolean) => void;
  readonly pick?: (current: string) => Promise<string | null>;
}

export function fallbackNotice({ from, to, reason }: { readonly from: string; readonly to: string; readonly reason: "overload" | "quota" }): string {
  return reason === "quota" ? tr("Quota di {from} finita · continuo con {to}", "{from} has no quota left · continuing with {to}", { from, to })
    : tr("{from} è sovraccarico · continuo con {to}", "{from} is overloaded · continuing with {to}", { from, to });
}

export const noFallbackChoice = (): FallbackChoice => ({ key: "off", label: tr("Nessuna riserva", "No fallback"), value: "off",
  detail: tr("Se il modello non risponde, Talos aspetta e riprova", "If the model does not answer, Talos waits and retries") });

export function unavailableFallback(names: readonly string[], fullName: FallbackCommandHost["fullName"]): string | undefined {
  const missing = names.filter(name => !fullName(name));
  return missing.length ? tr("Modello di riserva non disponibile: {names}. Scrivilo come servizio/modello e controlla di avere l'accesso.", "Fallback model not available: {names}. Write it as provider/model and check that you have access.", { names: missing.join(", ") }) : undefined;
}

export async function runFallbackCommand(args: string, host: FallbackCommandHost): Promise<void> {
  const saved = fallbackNames(host.current), written = args.trim();
  if (written === "status" || !written && !host.pick) {
    host.notify(saved.length ? tr("Modelli di riserva: {names} · /fallback off per toglierli", "Fallback models: {names} · /fallback off to remove them", { names: saved.join(", ") })
      : tr("Nessun modello di riserva · /fallback servizio/modello per sceglierlo", "No fallback model · /fallback provider/model to choose one"));
    return;
  }
  const chosen = written || await host.pick!(saved[0] ?? "off");
  if (chosen === null) return;
  const listed = chosen.split(",").map(name => name.trim()).filter(Boolean), names = fallbackNames(chosen);
  if (listed.length > MAX_FALLBACK_MODELS) { host.notify(tr("Puoi indicare al massimo {count} modelli di riserva", "You can set at most {count} fallback models", { count: MAX_FALLBACK_MODELS }), true); return; }
  const unavailable = unavailableFallback(names, host.fullName);
  if (unavailable) { host.notify(unavailable, true); return; }
  const models = [...new Set(names.map(name => host.fullName(name)!))];
  if (models.includes(host.mainModel)) { host.notify(tr("{model} è già il modello in uso: scegline un altro come riserva", "{model} is already the model in use: choose another one as fallback", { model: host.mainModel }), true); return; }
  host.save(models.join(","));
  host.notify(models.length ? tr("Se {model} è sovraccarico o la quota finisce, continuo con {names}", "If {model} is overloaded or its quota runs out, I continue with {names}", { model: host.mainModel, names: models.join(", ") })
    : tr("Nessun modello di riserva", "No fallback model"));
}
