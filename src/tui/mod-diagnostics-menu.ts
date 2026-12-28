import type { MiddlewareRegistry } from "../extensions/middleware.js";
import type { MiddlewareDiagnosticSnapshot, SkippedHook } from "../extensions/middleware-diagnostics.js";
import type { PluginPanelOptions } from "./plugin-editor.js";
import { selectOption, type SelectOption } from "./selector.js";
import { tr } from "./i18n.js";

export function modDiagnosticRows(snapshot: MiddlewareDiagnosticSnapshot, now = Date.now(), skipped: readonly SkippedHook[] = []): SelectOption<number | null>[] {
  const reasons = { timeout: tr("Tempo scaduto", "Timed out"), cancelled: tr("Annullato", "Cancelled"), unloaded: tr("Plugin rimosso", "Plugin unloaded") };
  return [
    ...snapshot.hooks.map(hook => ({ key: String(hook.id), label: hook.plugin,
      detail: `${hook.event} · ${hook.phase === "catch" ? "catch" : tr("Handler", "Handler")} · ${reasons[hook.reason]} · ${Math.max(0, Math.floor((now - hook.abandonedAt) / 1000))}s`, value: hook.id })),
    ...(snapshot.omitted ? [{ key: "omitted", label: tr("Altri hook: {count}", "Additional hooks: {count}", { count: snapshot.omitted }),
      detail: tr("Limite dei dettagli raggiunto; il conteggio si aggiorna alla conclusione.", "Detail limit reached; the count updates as hooks finish."), value: null }] : []),
    ...skipped.map((hook, at) => ({ key: "skipped-" + at, label: hook.plugin, detail: `${hook.event} · ${tr("Saltato: {count}", "Skipped: {count}", { count: hook.count })} · ${hook.message}`, value: -1 - at })),
    ...(!snapshot.hooks.length && !snapshot.omitted && !skipped.length ? [{ key: "empty", label: tr("Nessun hook rimasto attivo", "No unfinished hooks"),
      detail: tr("Nessuna invocazione in attesa dopo una cancellazione.", "No pending invocations after cancellation."), value: null }] : []),
  ];
}

export async function showModDiagnostics(registry: MiddlewareRegistry, opts: PluginPanelOptions): Promise<void> {
  const common = { ...opts, commandList: true, fullHeight: true, wide: true, striped: true, accentRows: true, labelRatio: .3 };
  const rows = () => modDiagnosticRows(registry.diagnostics(), Date.now(), registry.skippedHooks());
  while (!opts.signal.aborted) {
    const selected = await selectOption({ ...common, title: "/plugins · " + tr("Diagnostica hook", "Hook diagnostics"),
      hint: tr("Segnale di arresto già inviato; in attesa che il codice del plugin termini.", "Abort signal already sent; waiting for plugin code to finish."),
      options: rows(), refreshOptions: rows });
    if (!selected || selected.value === null) return;
    const details = () => {
      if (selected.value! < 0) return [{ key: selected.key, label: selected.label, detail: selected.detail ?? "", value: true }];
      const hook = registry.diagnostics().hooks.find(hook => hook.id === selected.value);
      return [{ key: String(selected.value), label: hook?.plugin ?? selected.label,
        detail: hook ? [tr("Evento: {event}", "Event: {event}", { event: hook.event }),
          tr("Fase: {phase}", "Phase: {phase}", { phase: hook.phase }),
          modDiagnosticRows({ hooks: [hook], omitted: 0 })[0]!.detail,
          tr("La voce scompare quando la promessa del plugin si conclude.", "This entry disappears when the plugin promise settles.")].join("\n")
          : tr("Invocazione conclusa", "Invocation finished"), value: true }];
    };
    await selectOption({ ...common, title: tr("Diagnostica hook", "Hook diagnostics"), messageView: true,
      initialDetails: true, options: details(), refreshOptions: details });
  }
}
