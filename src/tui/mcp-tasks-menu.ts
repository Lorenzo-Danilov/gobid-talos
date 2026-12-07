import type { Harness } from "../core/bootstrap.js";
import type { PluginPanelOptions } from "./plugin-editor.js";
import { selectOption } from "./selector.js";
export async function showMcpTasksMenu(harness: Harness, opts: PluginPanelOptions): Promise<void> {
  const common = { ...opts, commandList: true, fullHeight: true, wide: true, striped: true, accentRows: true };
  while (!opts.signal.aborted) {
    const entries = [...(harness.mcp?.tasks(harness.session.id) ?? []), ...harness.plugins.mcp.tasks(harness.session.id)];
    const selected = await selectOption({ ...common, title: "/mcp-tasks", hint: "Processi remoti · risultati persistenti · ripresa esplicita dopo una disconnessione", filterable: true,
      options: entries.length ? entries.map(task => ({ label: task.id, detail: `${task.server} · ${task.status} · ${task.message ?? ""}`, value: task })) : [{ label: "Nessun task remoto", detail: "I task vengono creati dai server MCP che li supportano", value: null }] });
    if (!selected?.value) return; const task = selected.value, runtime = harness.mcp && Object.hasOwn(harness.mcp.configurations(), task.server) ? harness.mcp : harness.plugins.mcp;
    const action = await selectOption({ ...common, title: `/mcp-tasks · ${task.id}`, hint: `${task.server} · ${task.status}`, options: [
      ...(task.status === "completed" ? [{ label: "Risultato", detail: "Apri l’output a pagine", value: "result" }] : []),
      ...(task.status === "unknown" ? [{ label: "Riprendi monitoraggio", detail: "Ricollega il task esistente senza rilanciare il comando", value: "resume" }] : []),
      ...(!["completed", "failed", "cancelled"].includes(task.status) ? [{ label: "Annulla task", detail: "Invia tasks/cancel al server", value: "cancel" }] : []),
      { label: "Indietro", detail: "Elenco dei task", value: "back" },
    ] });
    if (!action || action.value === "back") continue;
    try {
      if (action.value === "result") { let offset = 0; while (!opts.signal.aborted) { const page = runtime.taskResult(task.server, task.id, harness.session.id, offset);
        const next = await selectOption({ ...common, title: task.id, hint: `${offset + 1}–${Math.min(page.total, offset + page.text.length)} / ${page.total}\n${page.text}`, initialDetails: true,
          options: [...(offset + page.text.length < page.total ? [{ label: "Pagina successiva", detail: "", value: "next" }] : []), ...(offset ? [{ label: "Pagina precedente", detail: "", value: "previous" }] : []), { label: "Indietro", detail: "", value: "back" }] });
        if (!next || next.value === "back") break; offset = next.value === "next" ? offset + page.text.length : Math.max(0, offset - 24000);
      } } else {
        const approved = await selectOption({ ...common, title: "/mcp-tasks", hint: `${action.label}: ${task.id} · ${task.server}`, options: [{ label: "Conferma", detail: action.detail, value: true }, { label: "Annulla", detail: "", value: false }] }); if (!approved?.value) continue;
        if (action.value === "cancel") await runtime.cancelTask(task.server, task.id, harness.session.id, opts.signal);
        else await runtime.resumeTask(task.server, task.id, harness.session.id, { prompt: (label, secret, signal) => opts.ctl.promptInput(label, { panelTitle: "/mcp-tasks", secret, signal, maxLength: 16000 }) }, opts.signal);
      }
    } catch (error) { await selectOption({ ...common, title: "/mcp-tasks", messageView: true, options: [{ label: "Operazione non completata", detail: String(error), value: true }] }); }
  }
}
