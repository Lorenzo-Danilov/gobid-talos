import type { PiConfig } from "../core/config.js";
import { saveGlobalSettings } from "../core/settings.js";
import { notifyStatus } from "./command-feedback.js";
import { parseMotion, reducedMotion, setReducedMotion } from "./reduced-motion.js";
import type { InputControl } from "./repl.js";
import { tr } from "./i18n.js";

const unsaved = (saved: boolean): string => saved ? "" : tr(" Non salvata nella configurazione globale.", " Not saved to the global configuration.");

export function changeScreenReader(config: PiConfig, env: NodeJS.ProcessEnv, args: string, ctl: InputControl): PiConfig {
  const requested = args.trim().toLowerCase(), current = config.ui.screenReader === true;
  if (requested && requested !== "on" && requested !== "off") {
    notifyStatus(ctl, tr("Valore non valido: {p0}. Usa /screen-reader on oppure off", "Invalid value: {p0}. Use /screen-reader on or off", { p0: requested }), true);
    return config;
  }
  const value = requested ? requested === "on" : current;
  const saved = !requested || saveGlobalSettings(env, { ui: { screenReader: value } });
  notifyStatus(ctl, (value ? tr("Modalità per lettori di schermo: attiva.", "Screen reader mode: on.") : tr("Modalità per lettori di schermo: spenta.", "Screen reader mode: off."))
    + (value !== current ? tr(" Riavvia Talos per applicarla.", " Restart Talos to apply it.") : "")
    + (!value && env["TALOS_SCREEN_READER"] === "1" ? tr(" TALOS_SCREEN_READER=1 la tiene accesa.", " TALOS_SCREEN_READER=1 keeps it on.") : "") + unsaved(saved));
  return config;
}

export function changeMotion(config: PiConfig, env: NodeJS.ProcessEnv, args: string, ctl: InputControl): PiConfig {
  const current = config.ui.reducedMotion ?? "system", requested = args.trim();
  const value = requested ? parseMotion(requested) : current;
  if (!value) {
    notifyStatus(ctl, tr("Valore non valido: {p0}. Usa /reduced-motion system, on oppure off", "Invalid value: {p0}. Use /reduced-motion system, on or off", { p0: requested }), true);
    return config;
  }
  if (requested && !config.ui.screenReader) setReducedMotion({ setting: value });
  const saved = !requested || saveGlobalSettings(env, { ui: { reducedMotion: value } });
  notifyStatus(ctl, tr("Riduzione delle animazioni: {value} · animazioni {state}", "Reduced motion: {value} · animations {state}", { value,
    state: reducedMotion() ? tr("ferme", "still") : tr("attive", "active") }) + unsaved(saved));
  return { ...config, ui: { ...config.ui, reducedMotion: value } };
}
