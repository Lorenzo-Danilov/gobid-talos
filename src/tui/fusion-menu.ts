import type { Harness } from "../core/bootstrap.js";
import { DEFAULT_FUSION, fusionAvailability, type FusionConfig } from "../core/fusion.js";
import { modelVisibility } from "../core/hidden-models.js";
import { saveGlobalSettings } from "../core/settings.js";
import type { InputControl } from "./repl.js";
import type { TuiTheme } from "./branding.js";
import { selectOption } from "./selector.js";
import { notifyStatus } from "./command-feedback.js";
import { tr } from "./i18n.js";

type Action = "toggle" | "routes" | "gate" | "focus";

function unavailableText(): string {
  return tr("Fusion richiede una chiave OpenRouter: collegala con /login.", "Fusion needs an OpenRouter key: connect it with /login.");
}

function persistFusion(harness: Harness, ctl: InputControl, fusion: FusionConfig | null): void {
  saveGlobalSettings(harness.env, { fusion });
  harness.config = { ...harness.config, fusion };
  ctl.refresh?.();
}

async function pickRoutes(harness: Harness, ctl: InputControl, theme: TuiTheme, terminalColumns: () => number,
  fusion: FusionConfig, select: typeof selectOption): Promise<FusionConfig> {
  const visible = modelVisibility(harness.env, [...fusion.routes, harness.config.model]);
  const models = harness.providers.list().flatMap(provider => provider.models.map(model => `${provider.id}/${model}`))
    .filter(model => visible(model) && harness.providers.resolve(model) !== null);
  let routes = [...fusion.routes];
  for (;;) {
    const chosen = await select<string>({
      title: tr("Fusion: modelli candidati", "Fusion: candidate models"),
      hint: tr("Jev sceglie fra questi e il modello attivo per ogni compito nuovo. Invio aggiunge/toglie, Esc conferma.",
        "Jev picks among these and the active model for each new task. Enter adds/removes, Esc confirms."),
      options: models.map(model => ({ key: model, label: `${routes.includes(model) ? "[x]" : "[ ]"} ${model}`,
        detail: model === harness.config.model ? tr("attivo", "active") : "", value: model })),
      ctl, theme, terminalColumns, filterable: true,
    });
    if (!chosen) return { ...fusion, routes };
    routes = routes.includes(chosen.value) ? routes.filter(model => model !== chosen.value) : [...routes, chosen.value].slice(0, 15);
  }
}

export async function pickFusion(harness: Harness, ctl: InputControl, theme: TuiTheme,
  terminalColumns: () => number, select: typeof selectOption = selectOption): Promise<boolean> {
  const availability = fusionAvailability(harness.env);
  if (!availability.ok) {
    if (harness.config.fusion) persistFusion(harness, ctl, null);
    notifyStatus(ctl, unavailableText(), true);
    return false;
  }
  let fusion = harness.config.fusion ?? null;
  for (;;) {
    const on = fusion !== null;
    const draft = fusion ?? DEFAULT_FUSION;
    const options: { key: Action; label: string; detail: string; value: Action }[] = [
      { key: "toggle", value: "toggle", label: on ? tr("Disattiva Fusion", "Turn Fusion off") : tr("Attiva Fusion", "Turn Fusion on"),
        detail: tr("Jev decide, l'agente Talos esegue", "Jev decides, the Talos agent executes") },
      ...(on ? [
        { key: "routes" as const, value: "routes" as const, label: tr("Modelli candidati", "Candidate models"),
          detail: draft.routes.length ? draft.routes.join(", ") : tr("solo il modello attivo", "active model only") },
        { key: "gate" as const, value: "gate" as const, label: `Gate: ${draft.gate}`,
          detail: draft.gate === "auto"
            ? tr("Jev può saltare la conferma per azioni chiaramente sicure", "Jev may skip confirmation for clearly safe actions")
            : tr("Jev può solo bloccare o lasciar chiedere", "Jev can only block or defer to confirmation") },
        { key: "focus" as const, value: "focus" as const, label: `${tr("Focus per passo", "Step focus")}: ${draft.focus ? "on" : "off"}`,
          detail: "inspect / implement / verify / answer" },
      ] : []),
    ];
    const selected = await select<Action>({
      title: "Fusion · Jev + Talos (OpenRouter)",
      hint: tr("Esc chiude.", "Esc closes."), options, currentKey: "toggle", ctl, theme, terminalColumns,
    });
    if (!selected) return fusion !== null;
    if (selected.value === "toggle") fusion = on ? null : draft;
    else if (selected.value === "routes") fusion = await pickRoutes(harness, ctl, theme, terminalColumns, draft, select);
    else if (selected.value === "gate") fusion = { ...draft, gate: draft.gate === "guard" ? "auto" : "guard" };
    else fusion = { ...draft, focus: !draft.focus };
    persistFusion(harness, ctl, fusion);
    notifyStatus(ctl, fusion ? `Fusion on · gate ${fusion.gate} · focus ${fusion.focus ? "on" : "off"}` : "Fusion off");
  }
}
