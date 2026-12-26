import { randomUUID } from "node:crypto";
import type { Harness } from "../core/bootstrap.js";
import { ScheduledPrompts } from "../core/scheduled-prompts.js";
import { invokeToolCall } from "../core/tool-executor.js";
import type { ToolContext } from "../core/types.js";
import type { LiveScheduleAction, LiveScheduleJob, LiveScheduleOutcome } from "../live/live-schedules.js";
import type { TuiTheme } from "./branding.js";
import { tr } from "./i18n.js";
import type { InputControl } from "./repl.js";
import { scheduleLabel } from "./schedule-editor.js";
import { selectOption } from "./selector.js";
import { oneLine } from "./terminal-text.js";

export type LivePerson = (title: string, detail: string, signal: AbortSignal) => Promise<boolean | undefined>;

export function livePerson(o: { readonly ctl: () => InputControl | undefined; readonly theme: () => TuiTheme; readonly terminalColumns: () => number }): LivePerson {
  return async (title, detail, signal) => {
    const ctl = o.ctl();
    if (!ctl || signal.aborted) return undefined;
    const choice = await selectOption<boolean>({
      signal, permission: true, permissionText: true, title, hint: detail,
      options: [
        { key: "yes", label: tr("Sì, conferma", "Yes, confirm"), detail: tr("solo per questa volta", "just this once"), value: true },
        { key: "no", label: tr("No, annulla", "No, cancel"), detail: tr("lascia le automazioni come sono", "leave the automations as they are"), value: false },
      ],
      currentKey: "no", ctl, theme: o.theme(), terminalColumns: o.terminalColumns,
    });
    return signal.aborted ? undefined : choice?.value === true;
  };
}

function question(action: LiveScheduleAction, chat: string): string {
  const name = oneLine(chat);
  switch (action) {
    case "create": return tr("Zeron chiede di creare un'automazione nella chat «{name}»", "Zeron asks to create an automation in the chat “{name}”", { name });
    case "update": return tr("Zeron chiede di modificare un'automazione della chat «{name}»", "Zeron asks to change an automation of the chat “{name}”", { name });
    case "cancel": return tr("Zeron chiede di eliminare un'automazione della chat «{name}»", "Zeron asks to delete an automation of the chat “{name}”", { name });
    case "retry": return tr("Zeron chiede di ripetere un'esecuzione della chat «{name}»", "Zeron asks to repeat a run of the chat “{name}”", { name });
  }
}

export interface LiveScheduleTarget {
  readonly harness: Harness | undefined;
  readonly chat: string;
  readonly permissions: () => string;
  readonly person: LivePerson;
}

const failed = (error: string): LiveScheduleOutcome => ({ state: "failed", error });

export async function runLiveSchedule(job: LiveScheduleJob, target: LiveScheduleTarget, signal: AbortSignal): Promise<LiveScheduleOutcome> {
  const { harness } = target, unattended = (): boolean => ["plan", "dontAsk"].includes(target.permissions());
  if (!harness || harness.session.id !== job.sessionId) return failed(tr("La chat non è più aperta", "The chat is no longer open"));
  if (unattended()) return failed(tr("La modalità permessi di questa chat non consente automazioni", "This chat's permission mode does not allow automations"));
  const base = harness.host.currentContext().createToolContext?.(signal);
  if (!base) return failed(tr("strumenti non disponibili", "tools not available"));
  const current = job.action === "cancel" ? new ScheduledPrompts(harness.env).list(job.sessionId).find(task => task.id === job.input["id"]) : undefined;
  let asked = false, answer: boolean | undefined;
  const context: ToolContext = {
    ...base, invokeTool: undefined, ask: undefined,
    permissionDecision: call => {
      const rule = base.permissionDecision?.(call) ?? "none";
      return rule === "allow" ? "none" : rule;
    },
    confirm: async (_action, detail, requestSignal = signal) => {
      if (unattended()) return false;
      asked = true;
      answer = await target.person(question(job.action, target.chat), current ? `${scheduleLabel(current)}\n${detail}` : detail, requestSignal);
      return answer === true && !requestSignal.aborted && !unattended() && harness.session.id === job.sessionId;
    },
  };
  const result = await invokeToolCall({ type: "tool_call", id: "live-schedule-" + randomUUID(), name: "schedule", input: { ...job.input } }, context);
  if (!result.isError) return { state: "done" };
  if (signal.aborted || asked && answer === undefined) return { state: "interrupted" };
  return answer === false ? { state: "refused" } : failed(result.output);
}
