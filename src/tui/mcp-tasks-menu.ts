import { tr } from "./i18n.js";
import type { Harness } from "../core/bootstrap.js";
import type { PluginPanelOptions } from "./plugin-editor.js";
import { selectOption } from "./selector.js";
export async function showMcpTasksMenu(harness: Harness, opts: PluginPanelOptions): Promise<void> {
  const common = { ...opts, commandList: true, fullHeight: true, wide: true, striped: true, accentRows: true };
  while (!opts.signal.aborted) {
    const entries = [...(harness.mcp?.tasks(harness.session.id) ?? []), ...harness.plugins.mcp.tasks(harness.session.id)];
    const selected = await selectOption({ ...common, title: "/mcp-tasks", hint: tr("Lavori avviati sui server MCP · i risultati restano salvati", "Work started on MCP servers · results stay saved"), filterable: true,
      options: entries.length ? entries.map(task => ({ label: task.id, detail: `${task.server} · ${task.status} · ${task.message ?? ""}`, value: task })) : [{ label: tr("Nessun lavoro remoto", "No remote work"), detail: tr("Compaiono qui quando un server MCP ne avvia uno", "They appear here when an MCP server starts one"), value: null }] });
    if (!selected?.value) return; const task = selected.value, runtime = harness.mcp && Object.hasOwn(harness.mcp.configurations(), task.server) ? harness.mcp : harness.plugins.mcp;
    const action = await selectOption({ ...common, title: `/mcp-tasks · ${task.id}`, hint: `${task.server} · ${task.status}`, options: [
      ...(task.status === "completed" ? [{ label: tr("Risultato", "Result"), detail: tr("Leggi il risultato una pagina alla volta", "Read the result one page at a time"), value: "result" }] : []),
      ...(task.status === "unknown" ? [{ label: tr("Riprendi a seguirlo", "Follow it again"), detail: tr("Si ricollega al lavoro già avviato, senza ripeterlo", "Reconnects to the work already started, without repeating it"), value: "resume" }] : []),
      ...(!["completed", "failed", "cancelled"].includes(task.status) ? [{ label: tr("Ferma il lavoro", "Stop the work"), detail: tr("Chiede al server di fermarsi", "Asks the server to stop"), value: "cancel" }] : []),
      { label: tr("Indietro", "Back"), detail: tr("Torna all'elenco", "Back to the list"), value: "back" },
    ] });
    if (!action || action.value === "back") continue;
    try {
      if (action.value === "result") { let offset = 0; while (!opts.signal.aborted) { const page = runtime.taskResult(task.server, task.id, harness.session.id, offset);
        const next = await selectOption({ ...common, title: task.id, hint: `${offset + 1}–${Math.min(page.total, offset + page.text.length)} / ${page.total}\n${page.text}`, initialDetails: true,
          options: [...(offset + page.text.length < page.total ? [{ label: tr("Pagina successiva", "Next page"), detail: "", value: "next" }] : []), ...(offset ? [{ label: tr("Pagina precedente", "Previous page"), detail: "", value: "previous" }] : []), { label: tr("Indietro", "Back"), detail: "", value: "back" }] });
        if (!next || next.value === "back") break; offset = next.value === "next" ? offset + page.text.length : Math.max(0, offset - 24000);
      } } else {
        const approved = await selectOption({ ...common, title: "/mcp-tasks", hint: `${action.label}: ${task.id} · ${task.server}`, options: [{ label: tr("Conferma", "Confirm"), detail: action.detail, value: true }, { label: tr("Annulla", "Cancel"), detail: "", value: false }] }); if (!approved?.value) continue;
        if (action.value === "cancel") await runtime.cancelTask(task.server, task.id, harness.session.id, opts.signal);
        else await runtime.resumeTask(task.server, task.id, harness.session.id, { prompt: (label, secret, signal) => opts.ctl.promptInput(label, { panelTitle: "/mcp-tasks", secret, signal, maxLength: 16000 }) }, opts.signal);
      }
    } catch (error) { await selectOption({ ...common, title: "/mcp-tasks", messageView: true, options: [{ label: tr("Non riuscito", "It did not work"), detail: String(error), value: true }] }); }
  }
}
