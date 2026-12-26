import { hookToolContext } from "../hooks/tool-context.js";
import type { InputControl } from "./repl.js";
import { tr } from "./i18n.js";

export const REFUSE_WITH_NOTE = "refuse-with-note" as const;

export function refusalOption() {
  return { key: REFUSE_WITH_NOTE, label: tr("No, e di' cosa fare invece", "No, and say what to do instead"),
    detail: tr("blocca l'azione e manda a Talos il tuo testo", "block the action and send Talos your text"), value: REFUSE_WITH_NOTE };
}

export function refusalOptions(): readonly ReturnType<typeof refusalOption>[] {
  return hookToolContext.getStore()?.noteRefusal ? [refusalOption()] : [];
}

export async function askRefusalNote(ctl: Pick<InputControl, "promptInput">, signal: AbortSignal): Promise<"refused" | "back"> {
  const text = await ctl.promptInput(tr("Cosa deve fare Talos invece?", "What should Talos do instead?"),
    { panelTitle: tr("Azione rifiutata", "Action refused"), placeholder: tr("Es. usa npm invece di yarn", "E.g. use npm instead of yarn"), hint: tr("Invio manda il testo a Talos · Esc torna alla domanda", "Enter sends the text to Talos · Esc returns to the question"), maxLength: 4000, signal });
  if (signal.aborted) return "refused";
  if (text === null) return "back";
  hookToolContext.getStore()?.noteRefusal?.(text);
  return "refused";
}
