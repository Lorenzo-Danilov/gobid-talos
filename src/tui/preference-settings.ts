import { PREFERENCE_KEYS } from "../core/preference-rows.js";
import { tr } from "./i18n.js";
import type { SelectOption } from "./selector.js";

const THEME_KEYS: ReadonlySet<string> = new Set(["themeLight", "themeDark"]);
export const isPreference = (key: string): boolean => PREFERENCE_KEYS.has(key) || THEME_KEYS.has(key);

export function automaticThemeSettings(): readonly SelectOption<string>[] {
  return [
    { key: "themeLight", label: tr("Tema auto chiaro", "Light auto theme"), detail: tr("Quando il tema è auto e il terminale è chiaro", "When the theme is auto and the terminal is light"), value: "themeLight" },
    { key: "themeDark", label: tr("Tema auto scuro", "Dark auto theme"), detail: tr("Quando il tema è auto e il terminale è scuro", "When the theme is auto and the terminal is dark"), value: "themeDark" },
  ];
}

export function preferenceSettings(): readonly SelectOption<string>[] {
  return [
    { key: "mouse", label: "Mouse", detail: tr("off: la selezione e la rotella restano al terminale; per scorrere usa Pag↑ e Pag↓", "off: selection and wheel stay with the terminal; scroll with PgUp and PgDn"), value: "mouse" },
    { key: "wheelSpeed", label: tr("Velocità della rotella", "Wheel speed"), detail: tr("Righe per ogni scatto", "Lines per notch"), value: "wheelSpeed" },
    { key: "cursorShape", label: tr("Forma del cursore", "Cursor shape"), detail: tr("block: blocco · bar: barra · underline: sottolineato · terminal: come nel terminale", "block · bar · underline · terminal: same as the terminal"), value: "cursorShape" },
    { key: "timestamps", label: tr("Orari dei messaggi", "Message times"), detail: tr("Mostra a che ora hai scritto ogni messaggio e quando Talos ha finito", "Show when you wrote each message and when Talos finished"), value: "timestamps" },
    { key: "recapMinutes", label: tr("Riepilogo al rientro", "Recap when you return"), detail: tr("Minuti di assenza prima di riassumere il lavoro finito; 0 lo spegne", "Minutes away before finished work is summed up; 0 turns it off"), value: "recapMinutes" },
    { key: "tabProgress", label: tr("Avanzamento nella scheda", "Progress in the tab"), detail: tr("auto: solo nei terminali che lo mostrano · on: sempre · off: mai", "auto: only in terminals that show it · on: always · off: never"), value: "tabProgress" },
  ];
}
