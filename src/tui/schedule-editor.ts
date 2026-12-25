import type { ScheduledPrompt } from "../core/scheduled-prompts.js";
import { CommandWorkflowStore } from "../core/command-workflows.js";
import { unattendedProblem } from "../core/scheduled-workflow.js";
import { tr } from "./i18n.js";
import type { SelectOption } from "./selector.js";

export interface ScheduleEditorHost {
  choose<T>(options: readonly SelectOption<T>[], hint?: string): Promise<T | undefined>;
  input(label: string, initialValue?: string): Promise<string | null>;
  invoke(values: Record<string, unknown>): Promise<void>;
}

type TimingKind = "interval" | "cron" | "once";

export async function askTiming(host: ScheduleEditorHost, current?: ScheduledPrompt): Promise<Record<string, unknown> | undefined> {
  const kind = await host.choose<TimingKind>([
    { label: tr("A intervalli", "At intervals"), detail: tr("Si ripete ogni tot secondi", "Repeats every few seconds"), value: "interval" },
    { label: "Cron", detail: tr("Orario preciso, in formato cron: minuti ore giorno mese giorno-settimana", "Exact schedule, in cron format: minute hour day month weekday"), value: "cron" },
    { label: tr("Una volta sola", "Once"), detail: tr("Data e ora, per esempio 2026-12-31T09:00", "Date and time, for example 2026-12-31T09:00"), value: "once" },
  ]);
  if (!kind) return undefined;
  const label = kind === "cron" ? tr("Orario in formato cron", "Schedule in cron format") : kind === "once" ? tr("Data e ora, per esempio 2026-12-31T09:00", "Date and time, for example 2026-12-31T09:00") : tr("Ogni quanti secondi", "Every how many seconds");
  const answer = await host.input(label, kind === "interval" ? String(current?.everySeconds ?? 300) : kind === "cron" ? current?.cron ?? "" : "");
  if (!answer?.trim()) return undefined;
  return kind === "cron" ? { cron: answer } : kind === "once" ? { at: answer } : { every_seconds: Number(answer) };
}

export function scheduleLabel(task: ScheduledPrompt): string {
  return task.workflow ? tr("Comandi: {name}", "Commands: {name}", { name: task.workflow.name }) : task.prompt;
}

export function scheduleDetail(task: ScheduledPrompt): string {
  if (task.stopped) return tr("Fermata: il workflow è cambiato. Apri per controllarla e riattivarla", "Stopped: the workflow changed. Open it to check and turn it back on");
  const when = task.cron ?? (task.everySeconds ? `${task.everySeconds}s` : tr("una volta", "once"));
  return `${new Date(task.nextAt).toLocaleString()} · ${when} · ${task.timeZone}`;
}

export async function editSchedule(task: ScheduledPrompt, host: ScheduleEditorHost): Promise<void> {
  const action = await host.choose<"text" | "time" | "renew" | "cancel">([
    ...(task.workflow ? [] : [{ label: tr("Cambia il testo", "Change the text"), detail: tr("Ti chiede di nuovo conferma", "Asks for your confirmation again"), value: "text" as const }]),
    ...(task.stopped ? [{ label: tr("Controlla e riattiva", "Check and turn back on"), detail: tr("Mostra i comandi di adesso prima di chiedere conferma", "Shows the current commands before asking for confirmation"), value: "renew" as const }] : []),
    { label: tr("Cambia l'orario", "Change the time"), detail: tr("Il resto e le esecuzioni passate restano", "Everything else and the past runs stay"), value: "time" },
    { label: tr("Elimina la pianificazione", "Delete the schedule"), detail: tr("Non parte più; le esecuzioni in attesa si annullano", "It no longer starts; waiting runs are cancelled"), value: "cancel" },
  ], `${scheduleLabel(task)}\n${scheduleDetail(task)}`);
  if (action === "cancel") return host.invoke({ action: "cancel", id: task.id });
  if (action === "renew") return host.invoke({ action: "update", id: task.id });
  if (action === "time") {
    const timing = await askTiming(host, task);
    return timing ? host.invoke({ action: "update", id: task.id, ...timing }) : undefined;
  }
  if (action !== "text") return;
  const prompt = await host.input(tr("Cosa deve fare Talos?", "What should Talos do?"), task.prompt);
  if (prompt?.trim() && prompt.trim() !== task.prompt) await host.invoke({ action: "update", id: task.id, prompt });
}

export async function createSchedule(cwd: string, env: NodeJS.ProcessEnv, host: ScheduleEditorHost): Promise<void> {
  const workflows = new CommandWorkflowStore(cwd, env).list().workflows.filter((workflow) => !unattendedProblem(workflow));
  const target = workflows.length ? await host.choose<string>([
    { label: tr("Una richiesta a Talos", "A request to Talos"), detail: tr("La esegue il modello", "The model runs it"), value: "" },
    ...workflows.map((workflow) => ({ label: tr("Comandi: {name}", "Commands: {name}", { name: workflow.name }), detail: tr("Senza modello · {description}", "Without the model · {description}", { description: workflow.description }), value: workflow.name })),
  ], tr("Cosa deve partire?", "What should start?")) : "";
  if (target === undefined) return;
  const timing = await askTiming(host);
  if (!timing) return;
  if (!target) {
    const prompt = await host.input(tr("Cosa deve fare Talos?", "What should Talos do?"));
    if (prompt?.trim()) await host.invoke({ action: "create", prompt, ...timing });
    return;
  }
  const inputs: Record<string, string> = {};
  for (const input of workflows.find((workflow) => workflow.name === target)!.inputs ?? []) {
    const value = await host.input(input.description ? `${input.name} · ${input.description}` : input.name, input.default);
    if (value === null && input.default === undefined && input.required !== false) return;
    if (value !== null) inputs[input.name] = value;
  }
  await host.invoke({ action: "create", workflow: target, inputs, ...timing });
}
