import { tr } from "./i18n.js";
import type { Harness } from "../core/bootstrap.js";
import { saveGlobalSettings } from "../core/settings.js";
import { cachedModelCatalog, loadModelsDev } from "../providers/models-dev.js";
import { modelEfforts, type ModelEffort } from "../providers/model-effort.js";
import type { InputControl } from "./repl.js";
import type { TuiTheme } from "./branding.js";
import { selectOption, type SelectOption } from "./selector.js";
import { notifyStatus } from "./command-feedback.js";

function effortDescriptions(): Readonly<Record<ModelEffort, string>> {
  return {
    "": tr("Impostazione predefinita del provider", "Provider default"),
    none: tr("Reasoning disattivato", "Reasoning disabled"),
    minimal: tr("Ragionamento minimo", "Minimal reasoning"),
    low: tr("Ragionamento leggero", "Light reasoning"),
    medium: tr("Ragionamento intermedio", "Medium reasoning"),
    high: tr("Ragionamento approfondito", "Deep reasoning"),
    xhigh: tr("Ragionamento molto approfondito", "Very deep reasoning"),
    max: tr("Massimo livello disponibile per questo modello", "Highest level available for this model"),
  };
}

export async function pickEffort(fullModel: string, harness: Harness, ctl: InputControl, theme: TuiTheme,
  terminalColumns: () => number, select: typeof selectOption = selectOption): Promise<ModelEffort | null> {
  const metadata = cachedModelCatalog(harness.env).get(fullModel);
  const levels = modelEfforts(fullModel, metadata);
  const descriptions = effortDescriptions();
  const selected = await select<ModelEffort>({
    title: `${metadata?.name ?? fullModel.split("/").pop()} · effort`,
    commandList: true, wide: true, fullHeight: true, striped: true, coloredRows: true,
    filterable: true, searchPlaceholder: tr("Cerca un livello di effort", "Search effort levels"),
    hint: levels.length > 1 ? tr("Un livello maggiore può richiedere più tempo e token. Esc annulla la scelta del modello.", "A higher level may take more time and tokens. Esc cancels model selection.")
      : metadata?.reasoning === false ? tr("Questo modello non supporta reasoning.", "This model does not support reasoning.")
      : tr("Nessun controllo effort verificato per questo modello e provider: usa il predefinito.", "No verified effort control for this model and provider: use the default."),
    options: levels.map(level => ({ key: level, label: level || tr("predefinito", "default"), detail: descriptions[level], value: level })),
    currentKey: levels.includes(harness.config.effort) ? harness.config.effort : "",
    ctl, theme, terminalColumns,
  });
  return selected?.value ?? null;
}

export async function applyModelChoice(model: string, harness: Harness, ctl: InputControl, theme: TuiTheme,
  terminalColumns: () => number, select: typeof selectOption = selectOption, selectedEffort?: ModelEffort): Promise<boolean> {
  const resolved = harness.providers.resolve(model);
  if (!resolved) { notifyStatus(ctl, tr("Provider non configurato per {p0}", "Provider not configured for {p0}", { p0: model }), true); return false; }
  const fullModel = `${resolved.provider.id}/${resolved.modelId}`;
  if (selectedEffort === undefined) await loadModelsDev(harness.env);
  const effort = selectedEffort !== undefined ? (modelEfforts(fullModel).includes(selectedEffort) ? selectedEffort : "")
    : await pickEffort(fullModel, harness, ctl, theme, terminalColumns, select);
  if (effort === null) return false;
  const previous = harness.providers.resolve(harness.config.model);
  const previousModel = previous ? `${previous.provider.id}/${previous.modelId}` : harness.config.model;
  const modelChanged = previousModel !== fullModel;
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
