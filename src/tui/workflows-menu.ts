import { tr } from "./i18n.js";
import { workflowJobs } from "../core/workflow-jobs.js";
import type { Harness } from "../core/bootstrap.js";
import { discoverWorkflows, WorkflowStore, type WorkflowRun } from "../core/workflows.js";
import type { PluginPanelOptions } from "./plugin-editor.js";
import { selectOption } from "./selector.js";
export function workflowAgentOptions(run: Pick<WorkflowRun, "state" | "calls">): { key: string; label: string; detail: string; value: string }[] {
  return run.state !== "running" ? [] : run.calls.flatMap((call, index) => call.state === "running"
    ? [{ key: "agent:" + index, label: tr("Ferma solo: {name}", "Stop only: {name}", { name: call.label || String(index + 1) }), detail: tr("Gli altri agenti continuano", "The other agents continue"), value: "agent:" + index }] : []);
}
export async function showWorkflowsMenu(harness: Harness, opts: PluginPanelOptions): Promise<string | null> {
  const inventory = discoverWorkflows(harness.config.cwd, harness.env, harness.projectTrusted), store = new WorkflowStore(harness.env);
  const listOptions = () => [...inventory.workflows.map(workflow => ({ key: "script:" + workflow.name, label: workflow.name, detail: workflow.description, value: { name: workflow.name } as Record<string, string> })),
    ...store.list(harness.session.id).map(run => ({ key: "run:" + run.id, label: run.name, detail: `${run.state} · ${run.calls.filter(call => call.state === "completed").length}/${run.calls.length} agenti · ${run.phase}`, value: { run_id: run.id } })),
    ...inventory.errors.map(error => ({ key: "error:" + error, label: tr("Questo script non si carica", "This script does not load"), detail: error, value: { error } }))];
  const common = { ...opts, commandList: true, fullHeight: true, wide: true, striped: true, accentRows: true };
  const choice = await selectOption({ ...common, title: "/workflows", hint: tr("Script salvati · se si interrompono, riprendono da dove erano", "Saved scripts · if interrupted, they resume where they were"), filterable: true,
    options: listOptions(), refreshOptions: listOptions });
  if (!choice || choice.value["error"]) return null;
  if (choice.value["run_id"]) {
    const run = store.read(choice.value["run_id"], harness.session.id);
    const actions = () => {
      const current = store.read(run.id, harness.session.id);
      return [...workflowAgentOptions(current), ...(current.state === "running" ? [{ key: "stop", label: tr("Ferma il workflow", "Stop the workflow"), detail: `${current.calls.filter(call => call.state === "completed").length}/${current.calls.length} agenti · ${current.phase} · interrompe anche i sottoagenti`, value: "stop" }] : [{ key: "resume", label: "Riprendi", detail: tr("Non ripete i passi già riusciti", "Does not repeat the steps already done"), value: "resume" }]),
        { key: "back", label: tr("Indietro", "Back"), detail: tr("Lo storico resta salvato", "The history stays saved"), value: "back" }];
    };
    const action = await selectOption({ ...common, title: "/workflows · " + run.name, hint: run.error ?? run.logs.join("\n"),
      options: actions(), refreshOptions: actions });
    const agent = /^agent:(\d+)$/.exec(action?.value ?? "");
    if (agent) {
      try { workflowJobs.stopAgent(run.id, Number(agent[1]), harness.session.id); opts.ctl.write(tr("Agente fermato: gli altri continuano", "Agent stopped: the others continue") + "\n"); }
      catch { opts.ctl.write(tr("Questo agente ha già finito", "This agent has already finished") + "\n"); }
      return null;
    }
    if (action?.value === "stop") { workflowJobs.stop(run.id, harness.session.id); return null; }
    return action?.value === "resume" ? `Esegui workflow action=resume run_id=${JSON.stringify(run.id)}. Mostra il risultato finale.` : null;
  }
  const args = await opts.ctl.promptInput(tr("Dati da passare al workflow", "Data for the workflow"), { panelTitle: "/workflows", signal: opts.signal });
  return args === null ? null : `Esegui il tool workflow action=run name=${JSON.stringify(choice.value["name"])} args=${JSON.stringify(args)}. Mostra il risultato finale.`;
}
