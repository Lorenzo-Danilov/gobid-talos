import { tr } from "./i18n.js";
import type { SelectOption } from "./selector.js";

export function preferenceSettings(): readonly SelectOption<string>[] {
  return [
    { key: "mouse", label: "Mouse", detail: tr("off: la selezione e la rotella restano al terminale; per scorrere usa Pag↑ e Pag↓", "off: selection and wheel stay with the terminal; scroll with PgUp and PgDn"), value: "mouse" },
    { key: "wheelSpeed", label: tr("Velocità della rotella", "Wheel speed"), detail: tr("Righe per ogni scatto", "Lines per notch"), value: "wheelSpeed" },
    { key: "cursorShape", label: tr("Forma del cursore", "Cursor shape"), detail: tr("block: blocco · bar: barra · underline: sottolineato · terminal: come nel terminale", "block · bar · underline · terminal: same as the terminal"), value: "cursorShape" },
    { key: "timestamps", label: tr("Orari dei messaggi", "Message times"), detail: tr("Mostra a che ora hai scritto ogni messaggio e quando Talos ha finito", "Show when you wrote each message and when Talos finished"), value: "timestamps" },
    { key: "tabProgress", label: tr("Avanzamento nella scheda", "Progress in the tab"), detail: tr("auto: solo nei terminali che lo mostrano · on: sempre · off: mai", "auto: only in terminals that show it · on: always · off: never"), value: "tabProgress" },
  ];
}
