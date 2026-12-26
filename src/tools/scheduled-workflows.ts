import { errorText } from "../core/values.js";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { TalosPermMode } from "../core/config.js";
import { CommandWorkflowStore, commandWorkflowJobs, newRun, resolveInputs, type CommandWorkflow, type CommandWorkflowRun } from "../core/command-workflows.js";
import type { ScheduledDelivery, ScheduledPrompts, ScheduledWorkflowStarter } from "../core/scheduled-prompts.js";
import { unattendedProblem, workflowFingerprint, workflowMinutes, type ScheduledWorkflow } from "../core/scheduled-workflow.js";
import { interfaceText as tr } from "../core/translator.js";
import type { ToolContext } from "../core/types.js";
import type { RunMode } from "../extensions/types.js";
import { withLockSync } from "../gobidgroup/file-lock.js";
import { bashStepRunner, deniedSteps, runApprovalText } from "./command-workflow-tool.js";

export interface ScheduledWorkflowHost {
  readonly env: NodeJS.ProcessEnv;
  readonly trusted: boolean;
  cwd(): string;
  mode(): RunMode;
  permMode(): TalosPermMode;
  context(signal: AbortSignal): ToolContext | undefined;
  notify(text: string, level: "info" | "warn"): void;
}

export function prepareScheduledWorkflow(input: Readonly<Record<string, unknown>>, ctx: ToolContext, trusted: boolean): { readonly scheduled: ScheduledWorkflow; readonly consent: string } {
  const workflow = new CommandWorkflowStore(ctx.cwd, ctx.env ?? process.env).read(String(input["workflow"] ?? ""));
  if (!workflow) throw new Error("Workflow di comandi non trovato in questo progetto: salvalo prima con workflow action=create");
  const problem = unattendedProblem(workflow);
  if (problem) throw new Error(problem);
  const given = input["inputs"] && typeof input["inputs"] === "object" && !Array.isArray(input["inputs"]) ? input["inputs"] as Record<string, unknown> : {};
  const inputs = resolveInputs(workflow, given), maxMinutes = workflowMinutes(input["max_minutes"]), denied = deniedSteps(workflow, ctx, trusted);
  if (denied.length) throw new Error(`Workflow non pianificato: le regole dei permessi negano i passi ${denied.join(", ")}`);
  return {
    scheduled: { name: workflow.name, fingerprint: workflowFingerprint(workflow), inputs, cwd: ctx.cwd, maxMinutes },
    consent: [`Questi comandi partiranno da soli all'orario scelto, senza chiedere conferma e senza chiamare il modello, finche' Talos e' aperto su questa chat. Tempo massimo: ${maxMinutes} min.`,
      "Il consenso vale per il workflow scritto qui sotto: se cambia, l'automazione si ferma e avvisa. Non copre il contenuto degli script che i comandi avviano.", "", runApprovalText(workflow, inputs)].join("\n"),
  };
}

function readApproved(store: CommandWorkflowStore, approved: ScheduledWorkflow): CommandWorkflow | undefined {
  try {
    const workflow = store.read(approved.name);
    return workflow && workflowFingerprint(workflow) === approved.fingerprint && !unattendedProblem(workflow) ? workflow : undefined;
  } catch {
    return undefined;
  }
}

function startAlone(store: CommandWorkflowStore, name: string, start: () => Promise<CommandWorkflowRun>): Promise<CommandWorkflowRun> | undefined {
  mkdirSync(store.runsDirectory, { recursive: true, mode: 0o700 });
  return withLockSync(join(store.runsDirectory, "scheduled"), () => store.runs(name).some((run) => run.state === "running") ? undefined : start());
}

export function scheduledWorkflowStarter(host: ScheduledWorkflowHost): { readonly start: ScheduledWorkflowStarter; close(): void } {
  const lifetime = new AbortController(), running = new Set<string>();

  const execute = async (delivery: ScheduledDelivery, scheduler: ScheduledPrompts, token: string): Promise<void> => {
    const { task } = delivery, live = scheduler.list(task.sessionId).find((item) => item.id === task.id), approved = live?.workflow ?? task.workflow!;
    const finish = (ok: boolean, text: string, reason = ""): void => {
      if (lifetime.signal.aborted) return;
      scheduler.acknowledge(delivery.id, task.sessionId, ok, token, reason);
      host.notify(text, ok ? "info" : "warn");
    };
    const failed = (reason: string): void => finish(false, tr("Automazione {name} non riuscita: {reason}", "Automation {name} failed: {reason}", { name: approved.name, reason }), reason);
    try {
      const store = new CommandWorkflowStore(approved.cwd, host.env), workflow = readApproved(store, approved);
      if (!live || live.stopped) return failed(tr("è ferma: controllala e riattivala da /loop", "it is stopped: check it and turn it back on from /loop"));
      if (host.cwd() !== approved.cwd) return failed(tr("la chat è aperta in un'altra cartella", "the chat is open in another folder"));
      if (!workflow) {
        scheduler.stop(task.id, task.sessionId);
        const text = tr("Automazione {name} fermata: il workflow è cambiato dopo il tuo consenso. Controllalo e riattivalo da /loop.", "Automation {name} stopped: the workflow changed after you approved it. Check it and turn it back on from /loop.", { name: approved.name });
        return finish(false, text, text);
      }
      const base = host.context(lifetime.signal);
      if (!base?.tools) return failed(tr("strumenti non disponibili", "tools not available"));
      const context: ToolContext = { ...base, confirm: async () => false, ask: undefined };
      const denied = deniedSteps(workflow, context, host.trusted);
      if (denied.length) return failed(tr("le regole dei permessi negano {steps}", "the permission rules deny {steps}", { steps: denied.join(", ") }));
      const run = newRun(workflow, task.sessionId, "user", undefined, undefined, resolveInputs(workflow, approved.inputs));
      const done = startAlone(store, workflow.name, () => commandWorkflowJobs.start(workflow, run, { store, runStep: bashStepRunner(workflow, run, context, base.tools!) }));
      if (!done) return failed(tr("saltata, l'esecuzione precedente è ancora in corso", "skipped, the previous run is still in progress"));
      let expired = false;
      const stop = (): void => { commandWorkflowJobs.stop(run.id); };
      const limit = setTimeout(() => { expired = true; stop(); }, approved.maxMinutes * 60_000);
      lifetime.signal.addEventListener("abort", stop, { once: true });
      try {
        const result = await done;
        if (result.state === "succeeded") return finish(true, tr("Automazione {name} completata", "Automation {name} completed", { name: workflow.name }));
        const step = result.steps.find((item) => item.state === "failed" || item.state === "stopped")?.name ?? result.state;
        return failed(expired ? tr("fermata dopo {count} minuti", "stopped after {count} minutes", { count: approved.maxMinutes })
          : tr("passo {step}. I dettagli sono in /workflow", "step {step}. The details are in /workflow", { step }));
      } finally {
        clearTimeout(limit);
        lifetime.signal.removeEventListener("abort", stop);
      }
    } catch (error) {
      failed(errorText(error));
    }
  };

  return {
    start: (delivery, scheduler, token) => {
      if (lifetime.signal.aborted || running.has(delivery.id) || !["tui", "rpc"].includes(host.mode()) || ["plan", "dontAsk"].includes(host.permMode())) return;
      if (!scheduler.claim(delivery.id, delivery.task.sessionId, token)) return;
      running.add(delivery.id);
      void execute(delivery, scheduler, token).catch(() => {}).finally(() => { running.delete(delivery.id); });
    },
    close: () => { lifetime.abort(); },
  };
}
