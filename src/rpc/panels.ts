import type { AgentDeps } from "../core/agent.js";
import type { TalosPermMode } from "../core/config.js";
import { commandWorkflowJobs, stepSymbol, type CommandWorkflow, type CommandWorkflowRun, type StepRecord } from "../core/command-workflows.js";
import { GoalStore } from "../core/goals.js";
import { PERMISSION_MODES } from "../core/permission-policy.js";
import { permissionDecision, ruleDecision } from "../core/permission-rules.js";
import type { ToolContext } from "../core/types.js";
import { startCommandWorkflow, type WorkflowCompleter } from "../tools/command-workflow-tool.js";
import { permModeLabel } from "../tui/perm-mode.js";
import type { RpcModelControl } from "./model-control.js";
import type { RpcPermModeHost } from "./perm-modes.js";
import { workflowRunLine, workflowRunsText, type RpcWorkflowCatalog } from "./slash-commands.js";
import type { RpcAsk } from "./user-ask.js";
import type { RunBudget } from "../core/run-budget.js";
import { runLimitsPanel } from "./limits-panel.js";
import type { RpcPlanGroup } from "./plan-watch.js";
import type { PlanTaskStatus } from "../gobidgroup/plan-store.js";
import { durationLabel } from "../core/duration.js";

/** The terminal's setting panels over ACP: each is a choice the client shows as a question (an elicitation). */
export const RPC_PANEL_COMMANDS: ReadonlySet<string> = new Set(["model", "effort", "permissions", "limits"]);

type Emit = (event: { readonly type: string } & Record<string, unknown>) => void;

export interface RpcPanelHost {
  readonly ask: RpcAsk;
  readonly emit: Emit;
  readonly signal: AbortSignal;
  readonly models?: RpcModelControl;
  readonly permModes?: RpcPermModeHost;
  readonly budget?: RunBudget;
}

function say(emit: Emit, command: string, text: string): void {
  emit({ type: "command_output", command, text });
}

/** `/model`, `/effort`, `/permissions`: with an argument they apply it, without they ask. */
export async function runSettingPanel(command: string, args: string, host: RpcPanelHost): Promise<void> {
  const value = args.trim();
  if (command === "limits") return runLimitsPanel(value, { ask: host.ask, signal: host.signal, say: (text) => say(host.emit, command, text), ...(host.budget ? { budget: host.budget } : {}) });
  if (command === "permissions") {
    if (!host.permModes) return say(host.emit, command, "Modalita' dei permessi non disponibile in questa sessione.");
    const current = host.permModes.get();
    let mode = PERMISSION_MODES.find((entry) => entry === value || permModeLabel(entry) === value);
    if (!mode) {
      const labels = PERMISSION_MODES.map((entry) => `${permModeLabel(entry)}${entry === current ? " (attuale)" : ""}`);
      const picked = await host.ask(`Permessi · attuale: ${permModeLabel(current)}`, labels, host.signal);
      if (!picked) return;
      mode = PERMISSION_MODES[labels.indexOf(picked)];
    }
    if (!mode) return;
    host.permModes.set(mode as TalosPermMode);
    return say(host.emit, command, `Permessi: **${permModeLabel(host.permModes.get())}**`);
  }
  if (!host.models) return say(host.emit, command, "Modello non modificabile in questa sessione.");
  const state = await host.models.describe(false);
  if (command === "model") {
    let model = value;
    if (!model) {
      const labels = state.models.map((entry) => entry === state.model ? `${entry} (attuale)` : entry);
      const picked = await host.ask(`Modello · attuale: ${state.model}`, labels, host.signal);
      if (!picked) return;
      model = state.models[labels.indexOf(picked)] ?? "";
    }
    await host.models.approve?.({ model });
    const next = host.models.apply({ model });
    host.emit({ type: "model_state", state: next });
    return say(host.emit, command, `Modello: **${next.model}**${next.effort ? ` · sforzo ${next.effort}` : ""}`);
  }
  if (state.efforts.length <= 1 && !value) return say(host.emit, command, `Il modello ${state.model} non ha livelli di sforzo.`);
  let effort = value;
  if (!effort) {
    const labels = state.efforts.map((entry) => `${entry || "predefinito"}${entry === state.effort ? " (attuale)" : ""}`);
    const picked = await host.ask(`Sforzo · attuale: ${state.effort || "predefinito"}`, labels, host.signal);
    if (!picked) return;
    effort = state.efforts[labels.indexOf(picked)] ?? "";
  }
  const next = host.models.apply({ effort });
  host.emit({ type: "model_state", state: next });
  return say(host.emit, command, `Sforzo: **${next.effort || "predefinito"}** · ${next.model}`);
}

/** `/goal` without arguments: the terminal's menu. Returns the argument the chosen action stands for, or null. */
export async function goalPanel(agent: AgentDeps, host: RpcPanelHost): Promise<string | null> {
  const goal = new GoalStore(agent.config.sessionDir, agent.session.id).read();
  const SET = "Imposta obiettivo", PAUSE = "Pausa", RESUME = "Riprendi", CLEAR = "Rimuovi obiettivo", STATUS = "Mostra stato";
  const options = [SET, ...(goal ? [goal.state === "active" ? PAUSE : RESUME, CLEAR, STATUS] : [])];
  const head = goal ? `Obiettivo (${goal.state}, ${goal.rounds} verifiche): ${goal.condition}` : "Obiettivo: definisci una condizione finale verificabile";
  const picked = await host.ask(head, options, host.signal);
  if (!picked) return null;
  if (picked === SET) {
    const condition = await host.ask("Condizione di completamento: Talos continua finche' e' verificata", undefined, host.signal);
    return condition?.trim() || null;
  }
  return picked === PAUSE ? "pause" : picked === RESUME ? "resume" : picked === CLEAR ? "clear" : "status";
}

const RUNS = "Esecuzioni recenti";

/** `/workflow` without a name: the list as a choice, then the inputs it lacks. */
export async function workflowPanel(catalog: RpcWorkflowCatalog, host: RpcPanelHost): Promise<
  { readonly kind: "command"; readonly workflow: CommandWorkflow; readonly inputs: Record<string, string> } | { readonly kind: "script"; readonly name: string } | { readonly kind: "runs" } | null> {
  const rows = [
    ...catalog.commands.map((workflow) => {
      const last = catalog.runs(workflow.name)[0];
      return { label: `${workflow.name} — ${workflow.steps.length} passi · ${last ? workflowRunLine(last) : "mai eseguito"}`, pick: { kind: "command" as const, workflow } };
    }),
    ...catalog.scripts.map((script) => ({ label: `${script.name} — script`, pick: { kind: "script" as const, name: script.name } })),
  ];
  if (!rows.length) {
    say(host.emit, "workflow", "Nessun workflow in questo progetto. Chiedi a Talos di salvarne uno (es. \"salva il deploy come workflow\").");
    return null;
  }
  const labels = [...rows.map((row) => row.label), ...(catalog.runs().length ? [RUNS] : [])];
  const picked = await host.ask("Workflow del progetto", labels, host.signal);
  if (!picked) return null;
  if (picked === RUNS) return { kind: "runs" };
  const row = rows[labels.indexOf(picked)];
  if (!row) return null;
  if (row.pick.kind === "script") return row.pick;
  const inputs = await missingInputs(row.pick.workflow, {}, host);
  return inputs ? { kind: "command", workflow: row.pick.workflow, inputs } : null;
}

/** Asks the required inputs a workflow still lacks; null when one is left blank. */
export async function missingInputs(workflow: CommandWorkflow, given: Record<string, string>, host: RpcPanelHost): Promise<Record<string, string> | null> {
  const inputs = { ...given };
  for (const input of workflow.inputs ?? []) {
    if (inputs[input.name] !== undefined || input.default !== undefined || input.required === false) continue;
    const answer = await host.ask(`${workflow.name} · ${input.name}${input.description ? ` (${input.description})` : ""}`, undefined, host.signal);
    if (!answer?.trim()) return null;
    inputs[input.name] = answer.trim();
  }
  return inputs;
}

export function runsOutput(catalog: RpcWorkflowCatalog, name?: string): string {
  return workflowRunsText(catalog, name);
}

function stepLine(step: StepRecord, index: number): string {
  const head = `${stepSymbol(step.state)} ${index + 1}. ${step.name}`;
  if (step.state === "running") return `${head} …`;
  const facts = [durationLabel(step.duration_ms), step.exit_code !== undefined && step.exit_code !== null ? `exit ${step.exit_code}` : "",
    step.reason && step.reason !== `exit ${step.exit_code}` ? step.reason : ""].filter(Boolean).join(" · ");
  const lines = [facts ? `${head} (${facts})` : head];
  if (step.state === "failed" && step.output.trim()) lines.push(...step.output.trim().split("\n").slice(-8).map((line) => `    ${line}`));
  return lines.join("\n");
}

/** A run as a whole card: the header, every step with its state, and the outcome once it ends. */
export function workflowRunText(run: CommandWorkflowRun): string {
  const lines = [`▶ ${run.workflow} · ${run.steps.length} passi`, ...run.steps.map((step, index) => stepLine(step, index))];
  if (run.state !== "running") lines.push(`${stepSymbol(run.state)} ${run.state}${run.result ? ` · ${run.result}` : ""}`);
  return lines.join("\n");
}

/** Follows a run's updates and gives the lines of what changed: one per step that started or ended, as the terminal shows them. */
export class WorkflowProgress {
  private readonly seen = new Map<string, string>();
  private announced = new Set<string>();
  lines(run: CommandWorkflowRun): string {
    const out: string[] = [];
    if (!this.announced.has(run.id)) {
      this.announced.add(run.id);
      out.push(`▶ ${run.workflow} · ${run.steps.length} passi`);
    }
    run.steps.forEach((step, index) => {
      const key = `${run.id}:${index}`;
      if (step.state === "pending" || this.seen.get(key) === step.state) return;
      this.seen.set(key, step.state);
      out.push(stepLine(step, index));
    });
    if (run.state !== "running" && !this.seen.has(`${run.id}:end`)) {
      this.seen.set(`${run.id}:end`, run.state);
      out.push(`${stepSymbol(run.state)} ${run.state}${run.result ? ` · ${run.result}` : ""}`);
    }
    return out.length ? out.join("\n") + "\n" : "";
  }
}

/** The last line a step printed, for the to-do row of the step that runs. */
export function lastLine(output: string): string {
  const lines = output.split("\n").map((line) => line.trim()).filter(Boolean);
  const line = lines.at(-1) ?? "";
  return line.length > 120 ? `${line.slice(0, 117)}…` : line;
}

/** A run as a group of the to-do list: one task per step, the running one with what it printed last. */
export function workflowPlanGroup(run: CommandWorkflowRun): RpcPlanGroup {
  return {
    slug: `workflow-${run.id.slice(0, 8)}`,
    title: `Workflow ${run.workflow}`,
    tasks: run.steps.map((step, index) => {
      const status: PlanTaskStatus = step.state === "running" ? "running" : step.state === "succeeded" || step.state === "skipped" ? "completed"
        : step.state === "failed" || step.state === "stopped" ? "failed" : "pending";
      const last = step.state === "running" ? lastLine(step.output) : "";
      const note = step.state === "failed" ? ` — ✗ ${step.exit_code !== undefined && step.exit_code !== null ? `exit ${step.exit_code}` : step.reason ?? "fallito"}`
        : step.state === "stopped" ? " — fermato" : step.state === "skipped" ? " — saltato" : last ? ` — ${last}` : "";
      return { id: `W${index + 1}`, title: `${index + 1}. ${step.name}${note}`, status };
    }),
  };
}

function runSummary(run: CommandWorkflowRun): string {
  const started = Date.parse(run.started_at), ended = run.ended_at ? Date.parse(run.ended_at) : Date.now();
  const done = run.steps.filter((step) => step.state === "succeeded").length;
  const failed = run.steps.find((step) => step.state === "failed");
  const tail = failed?.output.trim() ? `\n\n**${failed.name}** · ultime righe:\n\n\`\`\`text\n${failed.output.trim().split("\n").slice(-12).join("\n")}\n\`\`\`` : "";
  return `${stepSymbol(run.state)} **${run.workflow}** · ${run.state} · ${done}/${run.steps.length} passi · ${durationLabel(ended - started)}${run.result ? `\n\n${run.result}` : ""}${tail}`;
}

/** A saved workflow started from the chat, like the terminal's panel: no model turn, its steps as the chat's activity. */
export async function runWorkflowLive(workflow: CommandWorkflow, inputs: Record<string, string>, options: {
  readonly agent: AgentDeps;
  readonly confirm: ToolContext["confirm"];
  readonly emit: Emit;
  readonly signal: AbortSignal;
  readonly complete?: WorkflowCompleter;
  /** Every update of the run: the caller shows its steps in the to-do list. */
  readonly onRun?: (run: CommandWorkflowRun) => void;
}): Promise<CommandWorkflowRun | null> {
  const { agent, emit } = options;
  const env = agent.env ?? process.env, cwd = agent.config.cwd, trusted = agent.projectTrusted === true;
  const ctx = {
    cwd, env, signal: options.signal, sessionId: agent.session.id, sessionDir: agent.config.sessionDir, tools: agent.tools,
    ...(agent.fsRoots ? { fsRoots: agent.fsRoots } : {}),
    permissionDecision: (call: Parameters<typeof permissionDecision>[1]) => ruleDecision({ env, cwd, trusted, session: agent.session }, call),
    confirm: options.confirm,
  } as unknown as ToolContext;
  try {
    const started = await startCommandWorkflow(workflow, ctx, {
      registry: agent.tools, trusted, origin: "user", notify: false, inputs, ...(options.complete ? { complete: options.complete } : {}),
      ...(options.onRun ? { onUpdate: options.onRun } : {}),
    });
    const stop = (): void => { commandWorkflowJobs.stop(started.run.id); };
    options.signal.addEventListener("abort", stop, { once: true });
    try {
      const run = await started.done;
      emit({ type: "command_output", command: "workflow", text: runSummary(run) });
      return run;
    } finally { options.signal.removeEventListener("abort", stop); }
  } catch (error) {
    emit({ type: "command_output", command: "workflow", text: `Workflow ${workflow.name} non avviato: ${(error as Error).message}` });
    return null;
  }
}
