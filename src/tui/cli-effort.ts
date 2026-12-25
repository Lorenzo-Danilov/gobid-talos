import type { Translator } from "../core/translator.js";
import type { EffortRefusal } from "../providers/effort-choice.js";
import { tr as translate } from "./i18n.js";

export function effortRefusalText(refusal: EffortRefusal, tr: Translator = translate): string {
  return refusal.allowed.length
    ? tr("{model} non accetta il livello di ragionamento \"{level}\". Livelli possibili: {levels}", "{model} does not accept the reasoning level \"{level}\". Available levels: {levels}",
      { model: refusal.model, level: refusal.effort, levels: refusal.allowed.join(", ") })
    : tr("{model} non permette di scegliere il livello di ragionamento: togli --effort", "{model} does not let you choose the reasoning level: remove --effort", { model: refusal.model });
}
