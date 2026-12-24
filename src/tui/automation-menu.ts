import { tr } from "./i18n.js";
import type { Harness } from "../core/bootstrap.js";
import { ScheduledPrompts } from "../core/scheduled-prompts.js";
import { GoalStore } from "../core/goals.js";
import { invokeToolCall } from "../core/tool-executor.js";
import type { PluginPanelOptions } from "./plugin-editor.js";
import { selectOption } from "./selector.js";

export async function showAutomationMenu(kind: "goal" | "loop", args: string, harness: Harness, opts: PluginPanelOptions): Promise<void> {
  const common = { ...opts, commandList: true, fullHeight: true, wide: true, striped: true, accentRows: true };
  const title = "/" + kind;
  const input = (label: string, initialValue = "") => opts.ctl.promptInput(label, { panelTitle: title, initialValue, maxLength: 16000, signal: opts.signal });
  const invoke = async (name: string, values: Record<string, unknown>) => {
    const result = await invokeToolCall({ type: "tool_call", id: "automation-ui-" + Date.now(), name, input: values }, {
      cwd: harness.config.cwd, env: harness.env, sessionId: harness.session.id, sessionDir: harness.config.sessionDir, tools: harness.tools, signal: opts.signal,
      confirm: async (_action, detail) => !!(await selectOption({ ...common, title, hint: detail,
        options: [{ label: tr("Conferma", "Confirm"), detail: tr("Applica a questa sessione", "Apply to this session"), value: true }, { label: tr("Annulla", "Cancel"), detail: tr("Lascia tutto com'è", "Leave everything as it is"), value: false }] }))?.value,
    });
    await selectOption({ ...common, title, messageView: true, initialDetails: true, options: [{ label: result.isError ? tr("Non riuscito", "It did not work") : tr("Aggiornato", "Updated"), detail: result.output, value: "back" }] });
  };
  if (kind === "goal") {
    const store = new GoalStore(harness.config.sessionDir, harness.session.id), goal = store.read();
    if (args.trim()) {
      await invoke("goal", ["pause", "resume", "clear", "status"].includes(args.trim()) ? { action: args.trim() } : { action: "set", condition: args.trim() }); return;
    }
    const action = await selectOption({ ...common, title, hint: goal ? tr("{p0} · {p1} verifiche\n{p2}\n{p3}", "{p0} · {p1} checks\n{p2}\n{p3}", { p0: goal.state, p1: goal.rounds, p2: goal.condition, p3: (goal.reason ?? "") }) : tr("Scrivi quando il lavoro si può dire finito", "Write when the work can be called finished"),
      options: [{ label: tr("Scegli l'obiettivo", "Set the goal"), detail: tr("Talos continua finché non è raggiunto", "Talos keeps going until it is reached"), value: "set" },
        ...(goal ? [{ label: goal.state === "active" ? tr("Pausa", "Pause") : tr("Riprendi", "Resume"), detail: tr("Obiettivo e storico restano salvati", "Goal and history stay saved"), value: goal.state === "active" ? "pause" : "resume" }, { label: tr("Togli l'obiettivo", "Remove the goal"), detail: tr("Talos smette di continuare da solo", "Talos stops continuing on its own"), value: "clear" }] : [])] });
    if (!action) return;
    if (action.value === "set") { const condition = await input(tr("Quando è finito?", "When is it finished?"), goal?.condition); if (condition?.trim()) await invoke("goal", { action: "set", condition }); }
    else await invoke("goal", { action: action.value });
    return;
  }
  const scheduler = new ScheduledPrompts(harness.env), match = /^(\d+(?:\.\d+)?)(s|m|h|d)\s+([\s\S]+)$/.exec(args.trim());
  if (match) { await invoke("schedule", { action: "create", every_seconds: Number(match[1]) * ({ s: 1, m: 60, h: 3600, d: 86400 }[match[2] as "s"] ?? 1), prompt: match[3] }); return; }
  const entries = scheduler.list(harness.session.id).filter(task => task.active);
  const choice = await selectOption({ ...common, title, filterable: true, searchPlaceholder: "Cerca pianificazioni", hint: tr("Richieste che partono da sole all'ora scelta · riprendono quando riapri la chat", "Requests that start on their own at the chosen time · they resume when you reopen the chat"),
    options: [{ label: tr("Nuova richiesta programmata", "New scheduled request"), detail: tr("A intervalli, a orario o una volta sola", "At intervals, on a schedule or once"), value: "__new__" },
      { label: tr("Esecuzioni", "Runs"), detail: tr("Richieste in attesa, concluse o da ripetere", "Requests waiting, finished or to repeat"), value: "__deliveries__" },
      ...entries.map(task => ({ label: task.prompt, detail: `${new Date(task.nextAt).toLocaleString()} · ${task.cron ?? `${task.everySeconds}s`} · ${task.timeZone}`, value: task.id }))] });
  if (!choice) return;
  if (choice.value === "__deliveries__") {
    scheduler.recover(harness.session.id);
    const delivery = await selectOption({ ...common, title: "/loop · " + tr("Esecuzioni", "Runs"), hint: tr("Invio su una non riuscita per ripeterla, dopo aver controllato cosa ha già fatto", "Enter on a failed one to repeat it, after checking what it already did"), options: scheduler.deliveries(harness.session.id).map(item => ({ label: item.task.prompt, detail: `${item.state} · ${new Date(item.task.nextAt).toLocaleString()}${item.error ? " · " + item.error : ""}`, value: item })) });
    if (delivery?.value.state === "failed") await invoke("schedule", { action: "retry", id: delivery.value.id });
    return;
  }
  if (choice.value !== "__new__") { await invoke("schedule", { action: "cancel", id: choice.value }); return; }
  const type = await selectOption({ ...common, title, options: [{ label: tr("A intervalli", "At intervals"), detail: tr("Si ripete ogni tot secondi", "Repeats every few seconds"), value: "interval" }, { label: "Cron", detail: tr("Orario preciso, in formato cron: minuti ore giorno mese giorno-settimana", "Exact schedule, in cron format: minute hour day month weekday"), value: "cron" }, { label: tr("Una volta sola", "Once"), detail: tr("Data e ora, per esempio 2026-12-31T09:00", "Date and time, for example 2026-12-31T09:00"), value: "once" }] });
  if (!type) return;
  const timing = await input(type.value === "cron" ? "Espressione cron" : type.value === "once" ? tr("Data e ora, per esempio 2026-12-31T09:00", "Date and time, for example 2026-12-31T09:00") : "Intervallo in secondi", type.value === "interval" ? "300" : ""); if (!timing) return;
  const prompt = await input(tr("Cosa deve fare Talos?", "What should Talos do?")); if (!prompt?.trim()) return;
  await invoke("schedule", { action: "create", prompt, ...(type.value === "cron" ? { cron: timing } : type.value === "once" ? { at: timing } : { every_seconds: Number(timing) }) });
}
