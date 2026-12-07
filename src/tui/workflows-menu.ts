import { workflowJobs } from "../core/workflow-jobs.js";
import type { Harness } from "../core/bootstrap.js";
import { discoverWorkflows, WorkflowStore } from "../core/workflows.js";
import type { PluginPanelOptions } from "./plugin-editor.js";
import { selectOption } from "./selector.js";
export async function showWorkflowsMenu(harness: Harness, opts: PluginPanelOptions): Promise<string | null> {
  const inventory = discoverWorkflows(harness.config.cwd, harness.env, harness.projectTrusted), store = new WorkflowStore(harness.env);
  const listOptions = () => [...inventory.workflows.map(workflow => ({ key: "script:" + workflow.name, label: workflow.name, detail: workflow.description, value: { name: workflow.name } as Record<string, string> })),
    ...store.list(harness.session.id).map(run => ({ key: "run:" + run.id, label: run.name, detail: `${run.state} · ${run.calls.filter(call => call.state === "completed").length}/${run.calls.length} agenti · ${run.phase}`, value: { run_id: run.id } })),
    ...inventory.errors.map(error => ({ key: "error:" + error, label: "Script non caricato", detail: error, value: { error } }))];
  const common = { ...opts, commandList: true, fullHeight: true, wide: true, striped: true, accentRows: true };
  const choice = await selectOption({ ...common, title: "/workflows", hint: "Script salvati · ripresa del prefisso completato · runtime isolato", filterable: true,
    options: listOptions(), refreshOptions: listOptions });
  if (!choice || choice.value["error"]) return null;
  if (choice.value["run_id"]) {
    const run = store.read(choice.value["run_id"], harness.session.id);
    const actions = () => {
      const current = store.read(run.id, harness.session.id);
      return [...(current.state === "running" ? [{ key: "stop", label: "Arresta workflow", detail: `${current.calls.filter(call => call.state === "completed").length}/${current.calls.length} agenti · ${current.phase} · interrompe anche i sottoagenti`, value: "stop" }] : [{ key: "resume", label: "Riprendi", detail: "Riusa i risultati prima del primo cambiamento", value: "resume" }]),
        { key: "back", label: "Indietro", detail: "Mantieni lo storico", value: "back" }];
    };
    const action = await selectOption({ ...common, title: "/workflows · " + run.name, hint: run.error ?? run.logs.join("\n"),
      options: actions(), refreshOptions: actions });
    if (action?.value === "stop") { workflowJobs.stop(run.id, harness.session.id); return null; }
    return action?.value === "resume" ? `Esegui workflow action=resume run_id=${JSON.stringify(run.id)}. Mostra il risultato finale.` : null;
  }
  const args = await opts.ctl.promptInput("Argomenti del workflow", { panelTitle: "/workflows", signal: opts.signal });
  return args === null ? null : `Esegui il tool workflow action=run name=${JSON.stringify(choice.value["name"])} args=${JSON.stringify(args)}. Mostra il risultato finale.`;
}
