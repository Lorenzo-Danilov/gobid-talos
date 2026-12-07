import type { InputControl } from "./repl.js";
import type { TuiTheme } from "./branding.js";
import { selectOption } from "./selector.js";
import { openLinkButton } from "./link-button.js";
import { oneLine } from "./terminal-text.js";
import { tr } from "./i18n.js";
import type { FeedbackDraft } from "./feedback-draft.js";

export function feedbackUrl(title: string, description: string): string {
  const url = new URL("https://github.com/GobidGroup/gobidgroup-talos/issues/new");
  url.searchParams.set("title", title);
  url.searchParams.set("body", description);
  return url.href;
}

export async function showFeedbackMenu(opts: {
  ctl: InputControl; theme: TuiTheme; terminalColumns: () => number; signal: AbortSignal; description?: string;
  open?: (url: string) => Promise<boolean>;
  draft?: (description: string, signal: AbortSignal) => Promise<FeedbackDraft>;
}): Promise<void> {
  const { ctl, theme, terminalColumns, signal } = opts;
  const common = { ctl, theme, terminalColumns, signal, commandList: true, fullHeight: true, wide: true };
  const describe = (initialValue = "") => ctl.promptInput(tr("Descrivi il problema o il suggerimento. Non includere password o chiavi API.",
    "Describe the problem or suggestion. Do not include passwords or API keys."), { panelTitle: "/feedback", initialValue, maxLength: 4000, signal,
      placeholder: tr("es. La lista MCP resta vuota dopo aver aggiunto un server", "e.g. The MCP list stays empty after adding a server"),
      hint: tr("Descrivi cosa non funziona: l’AI preparerà una bozza da rivedere prima dell’invio.", "Describe what went wrong: AI will prepare a draft for you to review before submitting.") });
  const initialDescription = opts.description?.trim() || (await describe())?.trim();
  if (!initialDescription || signal.aborted) return;
  let description: string = initialDescription;
  let title = oneLine(description).slice(0, 100);
  const show = (heading: string, detail: string) => selectOption({ ...common, title: heading, messageView: true, initialDetails: true,
    options: [{ label: "", detail, value: true }] });
  if (opts.draft) {
    const cancel = new AbortController(), finished = new AbortController();
    const busy = selectOption({ ...common, signal: AbortSignal.any([signal, finished.signal]), title: "/feedback",
      hint: tr("L’AI sta preparando la segnalazione…", "AI is preparing the report…"),
      options: [{ label: tr("Annulla", "Cancel"), detail: "", value: "cancel" }] }).then(() => { if (!finished.signal.aborted) cancel.abort(); });
    try {
      const generated = await opts.draft(description, AbortSignal.any([signal, cancel.signal]));
      if (cancel.signal.aborted || signal.aborted) return;
      title = generated.title; description = generated.description;
    } catch (error) {
      finished.abort(); await busy;
      if (!cancel.signal.aborted && !signal.aborted) await show("/feedback", (error as Error).message);
      return;
    } finally { finished.abort(); await busy; }
    await show(tr("Anteprima della segnalazione", "Report preview"), `${title}\n\n${description}`);
    if (signal.aborted) return;
  }
  while (!signal.aborted) {
    const choice = await selectOption({ ...common, title: "/feedback",
      hint: tr("La segnalazione sarà pubblica. Rivedi e invia la bozza su GitHub.", "The report will be public. Review and submit the draft on GitHub."),
      options: [
        { label: tr("Apri segnalazione su GitHub", "Open report on GitHub"), detail: title, value: "open", tone: "action" },
        { label: tr("Anteprima", "Preview"), detail: tr("Leggi il testo completo", "Read the full report"), value: "preview" },
        { label: tr("Modifica descrizione", "Edit description"), detail: oneLine(description), value: "description" },
        { label: tr("Modifica titolo", "Edit title"), detail: title, value: "title" },
        { label: tr("Annulla", "Cancel"), detail: "", value: "cancel" },
      ] });
    if (!choice || signal.aborted || choice.value === "cancel") return;
    if (choice.value === "preview") { await show(tr("Anteprima della segnalazione", "Report preview"), `${title}\n\n${description}`); continue; }
    if (choice.value === "description") {
      const value = (await describe(description))?.trim();
      if (value) description = value;
      continue;
    }
    if (choice.value === "title") {
      const value = (await ctl.promptInput(tr("Titolo della segnalazione", "Report title"), { panelTitle: "/feedback", initialValue: title, maxLength: 120 }))?.trim();
      if (value) title = oneLine(value);
      continue;
    }
    const url = feedbackUrl(title, description);
    let opened = false;
    try { opened = await (opts.open ?? openLinkButton)(url); } catch { }
    if (signal.aborted) return;
    if (opened) {
      await show(tr("Bozza aperta su GitHub", "Draft opened on GitHub"), tr("Completa l’invio nel browser. La segnalazione non è ancora stata pubblicata.",
        "Submit the report in your browser. It has not been published yet."));
      return;
    }
    await show(tr("Impossibile aprire il browser", "Could not open the browser"), tr("La bozza è pronta. Apri questo indirizzo nel browser:",
      "Your draft is ready. Open this address in your browser:") + `\n\n${url}`);
  }
}
