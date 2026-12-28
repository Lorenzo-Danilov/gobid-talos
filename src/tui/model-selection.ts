import { tr } from "./i18n.js";
import { permittedModel } from "../core/managed-policy.js";
import { effortDescriptions } from "./effort-labels.js";
import type { Harness } from "../core/bootstrap.js";
import { saveGlobalSettings } from "../core/settings.js";
import { cachedModelCatalog, loadModelsDev } from "../providers/models-dev.js";
import { modelEfforts, type ModelEffort } from "../providers/model-effort.js";
import type { InputControl } from "./repl.js";
import type { TuiTheme } from "./branding.js";
import { selectOption, type SelectOption } from "./selector.js";
import { notifyStatus } from "./command-feedback.js";

export async function pickEffort(fullModel: string, harness: Harness, ctl: InputControl, theme: TuiTheme,
  terminalColumns: () => number, select: typeof selectOption = selectOption): Promise<ModelEffort | null> {
  const metadata = cachedModelCatalog(harness.env).get(fullModel);
  const levels = modelEfforts(fullModel, metadata);
  const descriptions = effortDescriptions();
  const selected = await select<ModelEffort>({
    title: `${tr("Quanto deve ragionare", "How much to think")} · ${metadata?.name ?? fullModel.split("/").pop()}`,
    commandList: true, wide: true, fullHeight: true, striped: true, coloredRows: true,
    filterable: true, searchPlaceholder: tr("Cerca un livello", "Search levels"),
    hint: levels.length > 1 ? tr("Più il modello ragiona, più tempo e token usa", "The more the model thinks, the more time and tokens it uses")
      : metadata?.reasoning === false ? tr("Questo modello risponde senza ragionamento", "This model answers without reasoning")
      : tr("Per questo modello non si può regolare quanto ragiona", "You cannot adjust how much this model thinks"),
    options: levels.map(level => ({ key: level, label: level || tr("predefinito", "default"), detail: descriptions[level], value: level })),
    currentKey: levels.includes(harness.config.effort) ? harness.config.effort : "",
    ctl, theme, terminalColumns,
  });
  return selected?.value ?? null;
}

export async function applyModelChoice(model: string, harness: Harness, ctl: InputControl, theme: TuiTheme,
  terminalColumns: () => number, select: typeof selectOption = selectOption, selectedEffort?: ModelEffort): Promise<boolean> {
  const resolved = harness.providers.resolve(model);
  if (!resolved) {
    notifyStatus(ctl, permittedModel(harness.env, model) ? tr("Provider non configurato per {p0}", "Provider not configured for {p0}", { p0: model })
      : tr("Le regole aziendali non permettono {p0}", "Company rules do not allow {p0}", { p0: model }), true);
    return false;
  }
  const fullModel = `${resolved.provider.id}/${resolved.modelId}`;
  if (selectedEffort === undefined) await loadModelsDev(harness.env);
  const effort = selectedEffort !== undefined ? (modelEfforts(fullModel).includes(selectedEffort) ? selectedEffort : "")
    : await pickEffort(fullModel, harness, ctl, theme, terminalColumns, select);
  if (effort === null) return false;
  const previous = harness.providers.resolve(harness.config.model);
  const previousModel = previous ? `${previous.provider.id}/${previous.modelId}` : harness.config.model;
  const modelChanged = previousModel !== fullModel;
  if (modelChanged) try { await harness.approveModel?.(fullModel); } catch (error) { notifyStatus(ctl, (error as Error).message, true); return false; }
  saveGlobalSettings(harness.env, { model: fullModel, effort });
  harness.setModel(fullModel);
  harness.config = { ...harness.config, effort };
  if (modelChanged) notifyStatus(ctl, tr(
    "Cambio modello: la cache precedente potrebbe non essere riutilizzata. La prossima richiesta può avere costi maggiori o consumare più quota.",
    "Model changed: the previous cache may not be reused. The next request may cost more or use more quota."));
  ctl.refresh?.();
  return true;
}


export function preferredModelAccess(options: readonly SelectOption<string>[], currentModel: string): SelectOption<string> | null {
  const activeProvider = currentModel.split("/")[0];
  return options.find(option => option.value.split("/")[0] === activeProvider)
    ?? options.find(option => /^(claude-code|chatgpt|gemini-cli)\//.test(option.value))
    ?? options[0] ?? null;
}
