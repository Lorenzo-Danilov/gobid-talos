import type { Harness } from "../core/bootstrap.js";
import type { ToolContext } from "../core/types.js";
import { loadPermissionRules, permissionDecision } from "../core/permission-rules.js";
import { discoverWorkflows } from "../core/workflows.js";
import {
  CommandWorkflowStore, commandWorkflowJobs, stepSymbol, toolStepText,
  type CommandWorkflow, type CommandWorkflowRun, type RunState, type StepRecord, type StepState, type WorkflowStep,
} from "../core/command-workflows.js";
import { modelCompleter, startCommandWorkflow } from "../tools/command-workflow-tool.js";
import type { PluginPanelOptions } from "./plugin-editor.js";
import { selectOption, type SelectOption } from "./selector.js";
import { tr } from "./i18n.js";

type MenuValue =
  | { readonly kind: "new" } | { readonly kind: "scripts" } | { readonly kind: "error" }
  | { readonly kind: "workflow"; readonly name: string };

export function stateLabel(state: StepState | RunState): string {
  switch (state) {
    case "succeeded": return tr("riuscito", "succeeded");
    case "failed": return tr("fallito", "failed");
    case "running": return tr("in corso", "running");
    case "pending": return tr("in attesa", "pending");
    case "skipped": return tr("saltato", "skipped");
    case "stopped": return tr("fermato", "stopped");
    case "interrupted": return tr("interrotto", "interrupted");
  }
}

function tone(state: StepState | RunState): SelectOption<unknown>["tone"] {
  return state === "succeeded" ? "success" : state === "failed" || state === "interrupted" || state === "stopped" ? "error" : state === "running" ? "action" : undefined;
}

function durationLabel(ms: number | undefined): string {
  return ms === undefined ? "" : ms < 60000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.floor(ms / 60000)} min ${Math.round(ms % 60000 / 1000)} s`;
}

function localWhen(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

export function runSummary(run: CommandWorkflowRun): string {
  const done = run.steps.filter(step => step.state === "succeeded").length, failed = run.steps.find(step => step.state === "failed");
  const progress = tr("{done}/{total} passi", "{done}/{total} steps", { done, total: run.steps.length });
  return [`${stepSymbol(run.state)} ${stateLabel(run.state)}`, progress, failed ? tr("fallito: {step}", "failed: {step}", { step: failed.name }) : "", localWhen(run.started_at)].filter(Boolean).join(" · ");
}

export function stepOption(step: StepRecord, index: number): SelectOption<number> {
  const reason = step.reason && step.reason !== `exit ${step.exit_code}` ? step.reason : "";
  const facts = [stateLabel(step.state), step.kind === "prompt" ? "prompt" : step.kind === "tool" ? tr("strumento", "tool") : "", durationLabel(step.duration_ms), step.exit_code !== undefined && step.exit_code !== null ? tr("uscita {code}", "exit {code}", { code: step.exit_code }) : "", reason, step.command.split("\n")[0]!.slice(0, 120)];
  return { key: `step:${index}`, label: `${stepSymbol(step.state)} ${index + 1}. ${step.name}`, detail: facts.filter(Boolean).join(" · "), value: index, ...(tone(step.state) ? { tone: tone(step.state)! } : {}) };
}

export function definitionText(step: WorkflowStep): string {
  if (step.prompt !== undefined) return "prompt: " + step.prompt;
  if (step.tool !== undefined) return tr("strumento", "tool") + " " + toolStepText(step.tool, step.args);
  return step.run ?? "";
}

export function conditionLabel(step: WorkflowStep): string {
  return [step.if === "failure" ? tr("solo se un passo fallisce", "only after a failure") : step.if === "always" ? tr("sempre", "always") : "", step.when ? `when ${step.when}` : "",
    step.capture ? tr("cattura {names}", "captures {names}", { names: Object.keys(step.capture).join(", ") }) : ""].filter(Boolean).join(" · ");
}

export function outcomeRows(run: CommandWorkflowRun): SelectOption<number>[] {
  return [
    ...(run.result ? [{ key: "result", label: tr("Risultato", "Result"), detail: run.result.replace(/\s*\n\s*/g, " ⏎ "), value: -3 }] : []),
    ...(run.vars && Object.keys(run.vars).length ? [{ key: "vars", label: tr("Variabili", "Variables"), detail: Object.entries(run.vars).map(([key, value]) => `${key}=${value.length > 60 ? value.slice(0, 60) + "…" : value}`).join(" · "), value: -4 }] : []),
  ];
}

export function workflowRow(workflow: CommandWorkflow, last: CommandWorkflowRun | undefined): SelectOption<MenuValue> {
  const steps = tr("{count} passi", "{count} steps", { count: workflow.steps.length });
  const status = last ? runSummary(last) : tr("mai eseguito", "never run");
  return { key: "workflow:" + workflow.name, label: workflow.name, detail: `${workflow.description} · ${steps} · ${status}`, value: { kind: "workflow", name: workflow.name }, ...(last && tone(last.state) ? { tone: tone(last.state)! } : {}) };
}

export async function showCommandWorkflowsMenu(harness: Harness, opts: PluginPanelOptions): Promise<string | null> {
  const store = new CommandWorkflowStore(harness.config.cwd, harness.env);
  const common = { ...opts, commandList: true, fullHeight: true, wide: true, striped: true, accentRows: true, searchPlaceholder: tr("Cerca workflow", "Search workflows") };
  const scripts = discoverWorkflows(harness.config.cwd, harness.env, harness.projectTrusted).workflows.length;
  const show = (title: string, text: string) => selectOption({ ...common, title, messageView: true, initialDetails: true, options: [{ label: title, detail: text, value: "back" }] });
  const confirm = async (title: string, detail: string, yes: string, no: string) => (await selectOption({ ...common, title, hint: detail,
    options: [{ label: yes, detail: tr("Conferma", "Confirm"), value: true, tone: "action" as const }, { label: no, detail: tr("Nessuna modifica", "No changes"), value: false }] }))?.value === true;
  const toolContext = (signal: AbortSignal): ToolContext => ({
    cwd: harness.config.cwd, env: harness.env, signal, sessionId: harness.session.id, sessionDir: harness.config.sessionDir, tools: harness.tools,
    fsRoots: harness.fsRoots,
    permissionDecision: call => permissionDecision(loadPermissionRules(harness.env, harness.config.cwd, harness.projectTrusted, harness.session), call, harness.config.cwd, harness.env),
    confirm: async (action, detail) => confirm(`/workflow · ${action === "workflow" ? tr("avvio", "start") : action}`, detail, tr("Esegui", "Run"), tr("Annulla", "Cancel")),
  });

  const runView = async (runId: string): Promise<void> => {
    for (;;) {
      const rows = (): SelectOption<number>[] => {
        const run = store.readRun(runId);
        if (!run) return [];
        const head: SelectOption<number> = { key: "run", label: `${stepSymbol(run.state)} ${run.workflow}`, detail: `${runSummary(run)}${run.ended_at ? " · " + durationLabel(Date.parse(run.ended_at) - Date.parse(run.started_at)) : ""}`, value: -1, ...(tone(run.state) ? { tone: tone(run.state)! } : {}) };
        const stop: SelectOption<number>[] = commandWorkflowJobs.running(run.id) ? [{ key: "stop", label: tr("■ Ferma esecuzione", "■ Stop run"), detail: tr("Interrompe il passo in corso e salta i successivi", "Interrupts the current step and skips the rest"), value: -2, tone: "error" }] : [];
        return [head, ...run.steps.map(stepOption), ...outcomeRows(run), ...stop];
      };
      const choice = await selectOption({ ...common, title: "/workflow · " + tr("esecuzione", "run"), hint: tr("Esito di ogni passo, aggiornato dal vivo · Invio mostra l'output", "Result of each step, updated live · Enter shows the output"), options: rows(), refreshOptions: rows });
      if (!choice) return;
      if (choice.value === -2) { commandWorkflowJobs.stop(runId); continue; }
      const run = store.readRun(runId);
      const step = choice.value >= 0 ? run?.steps[choice.value] : undefined;
      if (choice.value === -3 && run?.result) await show(tr("Risultato", "Result"), run.result);
      if (choice.value === -4 && run?.vars) await show(tr("Variabili", "Variables"), Object.entries(run.vars).map(([key, value]) => `${key} = ${value}`).join("\n"));
      if (step) await show(`${stepSymbol(step.state)} ${step.name}`, `${step.kind === "prompt" ? "prompt:" : step.kind === "tool" ? tr("strumento:", "tool:") : "$"} ${step.command}${step.reason ? `\n${tr("Motivo", "Reason")}: ${step.reason}` : ""}\n\n${store.readLog(step).trim() || tr("(nessun output)", "(no output)")}`);
    }
  };

  const approveRun = async (workflow: CommandWorkflow): Promise<boolean> => {
    for (;;) {
      const choice = await selectOption<string | number>({ ...common, title: `/workflow · ${tr("avvio", "start")} · ${workflow.name}`,
        hint: tr("Controlla i comandi: vengono eseguiti in ordine nella sandbox", "Check the commands: they run in order in the sandbox"),
        options: [
          { key: "run", label: tr("▶ Esegui", "▶ Run"), detail: tr("Esegue i {count} passi qui sotto", "Runs the {count} steps below", { count: workflow.steps.length }), value: "run", tone: "action" as const },
          { key: "cancel", label: tr("Annulla", "Cancel"), detail: tr("Nessuna modifica", "No changes"), value: "cancel" },
          ...workflow.steps.map((step, index) => ({ key: "step" + index, label: `${index + 1}. ${step.name}`, value: index,
            detail: [definitionText(step).replace(/\s*\n\s*/g, " ⏎ "), conditionLabel(step), step.continue_on_error ? tr("prosegue se fallisce", "continues on failure") : "", step.vault_env ? "vault: " + Object.entries(step.vault_env).map(([key, name]) => `${key} ← ${name}`).join(", ") : ""].filter(Boolean).join(" · ") })),
        ] });
      if (!choice || choice.value === "cancel") return false;
      if (choice.value === "run") return true;
      const step = workflow.steps[choice.value as number]!;
      await show(`${(choice.value as number) + 1}. ${step.name}`, definitionText(step));
    }
  };

  const askInputs = async (workflow: CommandWorkflow): Promise<Record<string, string> | null> => {
    const values: Record<string, string> = {};
    for (const input of workflow.inputs ?? []) {
      const value = await opts.ctl.promptInput(input.description ? `${input.name}: ${input.description}` : input.name, { panelTitle: `/workflow · ${workflow.name}`, initialValue: input.default ?? "", maxLength: 4000, signal: opts.signal });
      if (value === null) return null;
      values[input.name] = value;
    }
    return values;
  };

  const start = async (workflow: CommandWorkflow): Promise<void> => {
    const inputs = await askInputs(workflow);
    if (inputs === null) return;
    if (!await approveRun(workflow)) return;
    const controller = new AbortController(), forward = () => controller.abort();
    opts.signal.addEventListener("abort", forward, { once: true });
    const base = toolContext(controller.signal);
    let approved = false;
    const ctx: ToolContext = { ...base, confirm: (action, detail, signal, origin) => {
      if (action === "workflow" && !approved) { approved = true; return Promise.resolve(true); }
      return base.confirm(action, detail, signal, origin);
    } };
    try {
      const started = await startCommandWorkflow(workflow, ctx, { registry: harness.tools, trusted: harness.projectTrusted, origin: "user", notify: false, inputs, complete: modelCompleter(harness.providers, () => harness.config) });
      await runView(started.run.id);
    } catch (error) {
      await show(tr("Workflow non avviato", "Workflow not started"), (error as Error).message);
    } finally { opts.signal.removeEventListener("abort", forward); }
  };

  const workflowView = async (name: string): Promise<string | null | undefined> => {
    for (;;) {
      const workflow = store.read(name);
      if (!workflow) return undefined;
      const actions = (): SelectOption<string>[] => {
        const last = store.lastRun(name), running = last && commandWorkflowJobs.running(last.id);
        return [
          running ? { key: "open", label: tr("• In esecuzione", "• Running"), detail: runSummary(last), value: "open", tone: "action" as const }
            : { key: "run", label: tr("▶ Avvia", "▶ Start"), detail: tr("Esegue i {count} passi in ordine dopo la tua conferma", "Runs the {count} steps in order after you confirm", { count: workflow.steps.length }), value: "run", tone: "action" as const },
          ...(last && !running ? [{ key: "last", label: tr("Ultima esecuzione", "Last run"), detail: runSummary(last), value: "last", ...(tone(last.state) ? { tone: tone(last.state)! } : {}) }] : []),
          { key: "steps", label: tr("Passi", "Steps"), detail: workflow.steps.map((step, index) => `${index + 1}. ${step.name}`).join(" · "), value: "steps" },
          { key: "history", label: tr("Storico", "History"), detail: tr("Esecuzioni salvate: {count}", "Saved runs: {count}", { count: store.runs(name).length }), value: "history" },
          { key: "edit", label: tr("Modifica con il modello", "Edit with the model"), detail: tr("Descrivi cosa cambiare", "Describe what to change"), value: "edit" },
          { key: "delete", label: tr("Elimina", "Delete"), detail: tr("Rimuove il workflow, lo storico resta", "Removes the workflow, history is kept"), value: "delete", tone: "error" as const },
        ];
      };
      const action = await selectOption({ ...common, title: "/workflow · " + workflow.name, hint: workflow.description, options: actions(), refreshOptions: actions });
      if (!action) return undefined;
      if (action.value === "run") await start(workflow);
      else if (action.value === "open" || action.value === "last") { const last = store.lastRun(name); if (last) await runView(last.id); }
      else if (action.value === "steps") {
        const step = await selectOption({ ...common, title: `/workflow · ${workflow.name} · ${tr("passi", "steps")}`, options: workflow.steps.map((item, index) => ({
          key: "s" + index, label: `${index + 1}. ${item.name}`, value: index,
          detail: [definitionText(item).split("\n")[0]!, conditionLabel(item), item.continue_on_error ? tr("prosegue se fallisce", "continues on failure") : "", item.vault_env ? "vault: " + Object.keys(item.vault_env).join(", ") : ""].filter(Boolean).join(" · ") })) });
        if (step) { const item = workflow.steps[step.value]!; await show(item.name, definitionText(item)); }
      }
      else if (action.value === "history") {
        const rows = () => store.runs(name).map(run => ({ key: run.id, label: `${stepSymbol(run.state)} ${localWhen(run.started_at)}`, detail: runSummary(run), value: run.id, ...(tone(run.state) ? { tone: tone(run.state)! } : {}) }));
        const picked = await selectOption({ ...common, title: `/workflow · ${workflow.name} · ${tr("storico", "history")}`, options: rows(), refreshOptions: rows });
        if (picked) await runView(picked.value);
      }
      else if (action.value === "edit") {
        const change = await opts.ctl.promptInput(tr("Cosa vuoi cambiare nel workflow?", "What do you want to change in the workflow?"), { panelTitle: "/workflow", maxLength: 8000, signal: opts.signal });
        if (change?.trim()) return tr("Aggiorna il workflow ordinario \"{name}\" con lo strumento workflow (prima action=show, poi action=update): {change}", "Update the ordinary workflow \"{name}\" with the workflow tool (first action=show, then action=update): {change}", { name, change: change.trim() });
      }
      else if (action.value === "delete") {
        if (await confirm("/workflow · " + workflow.name, tr("Eliminare il workflow {name}?", "Delete workflow {name}?", { name }), tr("Elimina", "Delete"), tr("Annulla", "Cancel"))) { store.delete(name); return undefined; }
      }
    }
  };

  for (;;) {
    const rows = (): SelectOption<MenuValue>[] => {
      const inventory = store.list();
      return [
        { key: "new", label: tr("+ Nuovo workflow", "+ New workflow"), detail: tr("Descrivi la procedura: il modello prepara i passi", "Describe the procedure: the model prepares the steps"), value: { kind: "new" }, tone: "action" },
        ...inventory.workflows.map(workflow => workflowRow(workflow, store.lastRun(workflow.name))),
        ...inventory.errors.map(error => ({ key: "error:" + error, label: tr("File non valido", "Invalid file"), detail: error, value: { kind: "error" } as MenuValue, tone: "error" as const })),
        ...(scripts ? [{ key: "scripts", label: tr("Workflow script di agenti", "Agent script workflows"), detail: tr("{count} script JavaScript che coordinano sotto-agenti", "{count} JavaScript scripts that coordinate sub-agents", { count: scripts }), value: { kind: "scripts" } as MenuValue }] : []),
      ];
    };
    const choice = await selectOption({ ...common, title: "/workflow", filterable: true, searchPlaceholder: tr("Cerca workflow", "Search workflows"),
      hint: tr("Procedure ripetibili del progetto (deploy, rilascio, setup) · salvate in {dir}", "Repeatable project procedures (deploy, release, setup) · saved in {dir}", { dir: store.directory }),
      options: rows(), refreshOptions: rows });
    if (!choice) return null;
    const value = choice.value;
    if (value.kind === "error") continue;
    if (value.kind === "scripts") return (await import("./workflows-menu.js")).showWorkflowsMenu(harness, opts);
    if (value.kind === "new") {
      const description = await opts.ctl.promptInput(tr("Cosa deve fare il workflow? (comandi, ordine, ambiente)", "What should the workflow do? (commands, order, environment)"), { panelTitle: "/workflow", maxLength: 8000, signal: opts.signal });
      if (!description?.trim()) continue;
      return tr("Crea un workflow ordinario con lo strumento workflow (action=create) per questa procedura: {text}\nUsa i comandi reali del progetto; se un passo non e' chiaro chiedimelo prima di salvarlo. Non eseguirlo.", "Create an ordinary workflow with the workflow tool (action=create) for this procedure: {text}\nUse the project's real commands; if a step is unclear ask me before saving it. Do not run it.", { text: description.trim() });
    }
    const result = await workflowView(value.name);
    if (typeof result === "string") return result;
  }
}
