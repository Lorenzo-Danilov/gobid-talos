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
        options: [{ label: "Conferma", detail: "Applica a questa sessione", value: true }, { label: "Annulla", detail: "Mantieni lo stato corrente", value: false }] }))?.value,
    });
    await selectOption({ ...common, title, messageView: true, initialDetails: true, options: [{ label: result.isError ? "Operazione non completata" : "Aggiornato", detail: result.output, value: "back" }] });
  };
  if (kind === "goal") {
    const store = new GoalStore(harness.config.sessionDir, harness.session.id), goal = store.read();
    if (args.trim()) {
      await invoke("goal", ["pause", "resume", "clear", "status"].includes(args.trim()) ? { action: args.trim() } : { action: "set", condition: args.trim() }); return;
    }
    const action = await selectOption({ ...common, title, hint: goal ? `${goal.state} · ${goal.rounds} verifiche\n${goal.condition}\n${goal.reason ?? ""}` : "Definisci una condizione finale verificabile",
      options: [{ label: "Imposta obiettivo", detail: "Continua finché la condizione viene verificata", value: "set" },
        ...(goal ? [{ label: goal.state === "active" ? "Pausa" : "Riprendi", detail: "Mantieni la condizione e lo storico", value: goal.state === "active" ? "pause" : "resume" }, { label: "Rimuovi obiettivo", detail: "Ferma le continuazioni automatiche", value: "clear" }] : [])] });
    if (!action) return;
    if (action.value === "set") { const condition = await input("Condizione di completamento", goal?.condition); if (condition?.trim()) await invoke("goal", { action: "set", condition }); }
    else await invoke("goal", { action: action.value });
    return;
  }
  const scheduler = new ScheduledPrompts(harness.env), match = /^(\d+(?:\.\d+)?)(s|m|h|d)\s+([\s\S]+)$/.exec(args.trim());
  if (match) { await invoke("schedule", { action: "create", every_seconds: Number(match[1]) * ({ s: 1, m: 60, h: 3600, d: 86400 }[match[2] as "s"] ?? 1), prompt: match[3] }); return; }
  const entries = scheduler.list(harness.session.id).filter(task => task.active);
  const choice = await selectOption({ ...common, title, filterable: true, searchPlaceholder: "Cerca pianificazioni", hint: "Timer della sessione · ripresi alla riapertura · fuso orario esplicito",
    options: [{ label: "Nuova pianificazione", detail: "Intervallo o cron", value: "__new__" },
      { label: "Consegne", detail: "Prompt in coda, completati o da riprendere", value: "__deliveries__" },
      ...entries.map(task => ({ label: task.prompt, detail: `${new Date(task.nextAt).toLocaleString()} · ${task.cron ?? `${task.everySeconds}s`} · ${task.timeZone}`, value: task.id }))] });
  if (!choice) return;
  if (choice.value === "__deliveries__") {
    scheduler.recover(harness.session.id);
    const delivery = await selectOption({ ...common, title: "/loop · consegne", hint: "Invio su una consegna fallita: conferma il retry dopo aver verificato i risultati", options: scheduler.deliveries(harness.session.id).map(item => ({ label: item.task.prompt, detail: `${item.state} · ${new Date(item.task.nextAt).toLocaleString()}${item.error ? " · " + item.error : ""}`, value: item })) });
    if (delivery?.value.state === "failed") await invoke("schedule", { action: "retry", id: delivery.value.id });
    return;
  }
  if (choice.value !== "__new__") { await invoke("schedule", { action: "cancel", id: choice.value }); return; }
  const type = await selectOption({ ...common, title, options: [{ label: "Intervallo", detail: "Ripeti ogni N secondi", value: "interval" }, { label: "Cron", detail: "Cinque campi: minuti ore giorno mese settimana", value: "cron" }, { label: "Una volta", detail: "Data e ora ISO", value: "once" }] });
  if (!type) return;
  const timing = await input(type.value === "cron" ? "Espressione cron" : type.value === "once" ? "Data e ora ISO" : "Intervallo in secondi", type.value === "interval" ? "300" : ""); if (!timing) return;
  const prompt = await input("Prompt da eseguire"); if (!prompt?.trim()) return;
  await invoke("schedule", { action: "create", prompt, ...(type.value === "cron" ? { cron: timing } : type.value === "once" ? { at: timing } : { every_seconds: Number(timing) }) });
}
