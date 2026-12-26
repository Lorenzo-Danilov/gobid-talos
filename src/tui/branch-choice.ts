import type { Harness } from "../core/bootstrap.js";
import { branchNodes, continueFrom, summarizeBranch } from "../core/branch-summary.js";
import type { PluginPanelOptions } from "./plugin-editor.js";
import { runtimeError } from "./runtime-error.js";
import { selectOption } from "./selector.js";
import { tr } from "./i18n.js";

export function canSummarize(harness: Harness, target: string | null): boolean {
  return Boolean(harness.providers.resolve(harness.config.model)) && branchNodes(harness.session, target).some(node => node.message.role === "assistant");
}

export async function moveTo(harness: Harness, target: string | null, options: { readonly summarize: boolean; readonly filesRestored: boolean; readonly beforeMove?: () => void }, opts: Pick<PluginPanelOptions, "ctl" | "signal">): Promise<void> {
  const deps = harness.deps(async () => false);
  let summary: string | undefined;
  if (options.summarize) {
    opts.ctl.setStatus(tr("Riassumo la parte di chat che lasci…", "Summarizing the part of the chat you are leaving…"));
    try { summary = await summarizeBranch(deps, target, opts.signal); }
    catch (error) {
      if (opts.signal.aborted) throw new Error(tr("Riassunto interrotto: non è cambiato niente.", "Summary interrupted: nothing changed."));
      throw new Error(tr("Riassunto non riuscito, non è cambiato niente: {p0}", "Summary failed, nothing changed: {p0}", { p0: runtimeError((error as Error).message) }));
    }
    finally { opts.ctl.setStatus(null); }
  }
  options.beforeMove?.();
  if (!await continueFrom(deps, target, { summary, filesRestored: options.filesRestored }, opts.signal)) throw new Error(tr("Questo punto della chat non è più disponibile", "This point in the chat is no longer available"));
}

export async function goToPoint(harness: Harness, target: string | null, opts: PluginPanelOptions): Promise<boolean> {
  let summarize = false;
  if (canSummarize(harness, target)) {
    const choice = await selectOption({ ...opts, commandList: true, wide: true, fullHeight: true, title: "/tree · " + tr("Cosa fare della parte che lasci", "What to do with the part you are leaving"),
      hint: tr("Resta comunque in /tree. I file non cambiano.", "It stays in /tree anyway. Files do not change."),
      options: [
        { label: tr("Vai a quel punto", "Go to that point"), detail: tr("Talos non saprà cosa è successo nella parte lasciata", "Talos will not know what happened in the part you leave"), value: "go" },
        { label: tr("Vai e porta un riassunto", "Go and bring a summary"), detail: tr("Il modello riassume la parte lasciata e lo aggiunge alla chat", "The model summarizes the part you leave and adds it to the chat"), value: "summary" },
        { label: tr("Annulla", "Cancel"), detail: tr("Lascia tutto com'è", "Leave everything as it is"), value: "" },
      ] });
    if (!choice?.value || opts.signal.aborted) return false;
    summarize = choice.value === "summary";
  }
  await moveTo(harness, target, { summarize, filesRestored: false }, opts);
  return true;
}
