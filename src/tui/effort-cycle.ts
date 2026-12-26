import { withKeys } from "./key-bindings.js";
import type { Harness } from "../core/bootstrap.js";
import { saveGlobalSettings } from "../core/settings.js";
import { modelEfforts, type ModelEffort } from "../providers/model-effort.js";
import { cachedModelCatalog } from "../providers/models-dev.js";
import { notifyStatus } from "./command-feedback.js";
import type { InputControl } from "./repl.js";
import { tr } from "./i18n.js";

export function nextEffort(levels: readonly ModelEffort[], current: string | undefined): ModelEffort | undefined {
  if (levels.length < 2) return undefined;
  return levels[(levels.indexOf((current ?? "") as ModelEffort) + 1) % levels.length];
}

export function applyEffort(harness: Pick<Harness, "config" | "env" | "session">, ctl: InputControl, effort: ModelEffort): boolean {
  const changed = (harness.config.effort ?? "") !== effort;
  harness.config = { ...harness.config, effort };
  saveGlobalSettings(harness.env, { effort });
  const warn = changed && harness.session.history().length > 0;
  if (warn) notifyStatus(ctl, tr(
    "Effort cambiato: la cache della conversazione potrebbe non essere riutilizzata. La prossima richiesta può avere costi maggiori o consumare più quota.",
    "Effort changed: the conversation cache may not be reused. The next request may cost more or use more quota."));
  return warn;
}

export function cycleEffort(harness: Harness, ctl: InputControl, busy: boolean): void {
  if (busy) { notifyStatus(ctl, tr("L'effort si cambia a fine turno.", "The effort can be changed when the turn ends.")); return; }
  const resolved = harness.providers.resolve(harness.config.model);
  const model = resolved ? `${resolved.provider.id}/${resolved.modelId}` : harness.config.model;
  const effort = nextEffort(modelEfforts(model, cachedModelCatalog(harness.env).get(model)), harness.config.effort);
  if (effort === undefined) { notifyStatus(ctl, tr("Questo modello non ha livelli di effort tra cui scegliere.", "This model has no effort levels to choose from.")); return; }
  const warned = applyEffort(harness, ctl, effort);
  if (!warned) notifyStatus(ctl, withKeys(tr("Effort: {level} · Alt+E per cambiarlo ancora", "Effort: {level} · Alt+E to change it again", { level: effort || "default" })));
  ctl.refresh?.();
}
