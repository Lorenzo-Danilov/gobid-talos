import { tr } from "./i18n.js";
import { monitors } from "../core/monitors.js";
import type { PluginPanelOptions } from "./plugin-editor.js";
import { selectOption } from "./selector.js";

export async function showMonitorsMenu(sessionId: string, opts: PluginPanelOptions): Promise<void> {
  const common = { ...opts, fullHeight: true, commandList: true, wide: true };
  while (!opts.signal.aborted) {
    const entries = monitors.list(sessionId);
    const selected = await selectOption({ ...common, title: "/monitor", searchPlaceholder: "Cerca monitor", filterable: true,
      hint: tr("Cosa sta tenendo d'occhio Talos", "What Talos is watching"),
      options: entries.length ? entries.map(entry => ({ label: `${entry.id} · ${entry.source}`, detail: tr("{p0} · {p1} avvisi · {p2}", "{p0} · {p1} alerts · {p2}", { p0: entry.status, p1: entry.events, p2: (entry.deadline ? Math.max(0, Math.ceil((entry.deadline - Date.now()) / 1000)) + "s" : "sessione") }), value: entry.id }))
        : [{ label: tr("Niente sotto osservazione", "Nothing being watched"), detail: tr("Chiedi a Talos di seguire un log, una cartella o un servizio", "Ask Talos to follow a log, a folder or a service"), value: "" }] });
    if (!selected?.value) return;
    const entry = entries.find(entry => entry.id === selected.value)!;
    const action = await selectOption({ ...common, title: `/monitor · ${entry.id}`, hint: entry.source,
      options: entry.status === "running" ? [{ label: tr("Smetti di seguirlo", "Stop watching it"), detail: tr("Niente più avvisi da qui", "No more alerts from here"), value: true }, { label: tr("Indietro", "Back"), detail: tr("Continua a seguirlo", "Keep watching it"), value: false }]
        : [{ label: tr("Non lo seguo più", "No longer watching it"), detail: tr("Avvisi ricevuti: {p0}", "Alerts received: {p0}", { p0: entry.events }), value: false }] });
    if (action?.value) monitors.stop(entry.id, sessionId);
  }
}
