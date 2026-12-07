import { monitors } from "../core/monitors.js";
import type { PluginPanelOptions } from "./plugin-editor.js";
import { selectOption } from "./selector.js";

export async function showMonitorsMenu(sessionId: string, opts: PluginPanelOptions): Promise<void> {
  const common = { ...opts, fullHeight: true, commandList: true, wide: true };
  while (!opts.signal.aborted) {
    const entries = monitors.list(sessionId);
    const selected = await selectOption({ ...common, title: "/monitor", searchPlaceholder: "Cerca monitor", filterable: true,
      hint: "Eventi in tempo reale · shell, file e WebSocket",
      options: entries.length ? entries.map(entry => ({ label: `${entry.id} · ${entry.source}`, detail: `${entry.status} · ${entry.events} eventi · ${entry.deadline ? Math.max(0, Math.ceil((entry.deadline - Date.now()) / 1000)) + "s" : "sessione"}`, value: entry.id }))
        : [{ label: "Nessun monitor", detail: "Chiedi a Talos di seguire un log, una cartella o un servizio", value: "" }] });
    if (!selected?.value) return;
    const entry = entries.find(entry => entry.id === selected.value)!;
    const action = await selectOption({ ...common, title: `/monitor · ${entry.id}`, hint: entry.source,
      options: entry.status === "running" ? [{ label: "Arresta monitor", detail: "Ferma la sorgente e le notifiche", value: true }, { label: "Indietro", detail: "Mantieni il monitor attivo", value: false }]
        : [{ label: "Monitor terminato", detail: `${entry.events} eventi ricevuti`, value: false }] });
    if (action?.value) monitors.stop(entry.id, sessionId);
  }
}
