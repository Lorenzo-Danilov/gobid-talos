import type { ToolRegistry } from "./registry.js";
import { ScheduledPrompts } from "../core/scheduled-prompts.js";
import { GoalStore } from "../core/goals.js";
import { runtimeEvents } from "../core/runtime-events.js";

export function registerAutomationTools(tools: ToolRegistry, env: NodeJS.ProcessEnv): void {
  const scheduler = new ScheduledPrompts(env);
  tools.register({ name: "schedule", execution: "serial", capabilities: ["automation.schedule"],
    description: "Pianifica un prompt autorizzato in questa sessione: every_seconds, cron a cinque campi oppure at ISO. Supporta time_zone IANA ed expires_at. list/cancel mantengono l’isolamento tra sessioni. I timer si riprendono quando la sessione viene riaperta; non sono un servizio cloud a Talos chiuso.",
    schema: { type: "object", properties: { action: { type: "string", enum: ["create", "list", "cancel", "deliveries", "retry"] }, prompt: { type: "string" }, every_seconds: { type: "number" }, cron: { type: "string" }, at: { type: "string" }, time_zone: { type: "string" }, expires_at: { type: "string" }, id: { type: "string" } }, required: ["action"] },
    handler: async (input, ctx) => {
      if (!ctx.sessionId) return { output: "Pianificazione senza sessione", isError: true };
      if (input["action"] === "list") return JSON.stringify(scheduler.list(ctx.sessionId));
      if (input["action"] === "deliveries") { scheduler.recover(ctx.sessionId); return JSON.stringify(scheduler.deliveries(ctx.sessionId)); }
      const recovery = input["action"] === "retry" ? scheduler.deliveries(ctx.sessionId).find(item => item.id === input["id"])?.error : undefined;
      if (!await ctx.confirm("schedule", `${input["action"]}: ${input["prompt"] ?? input["id"]}\n${input["cron"] ?? input["at"] ?? input["every_seconds"] ?? ""}${recovery ? "\n" + recovery : ""}`, ctx.signal)) return { output: "Pianificazione non autorizzata", isError: true };
      ctx.signal.throwIfAborted();
      if (input["action"] === "retry") { scheduler.retry(String(input["id"]), ctx.sessionId); return "Consegna rimessa in coda"; }
      if (input["action"] === "cancel") { scheduler.cancel(String(input["id"]), ctx.sessionId); return "Pianificazione annullata"; }
      if (input["action"] !== "create") return { output: "Azione non valida", isError: true };
      return JSON.stringify(scheduler.create(ctx.sessionId, input));
    },
  }, true);
  tools.register({ name: "goal", execution: "serial", capabilities: ["automation.goal"],
    description: "Imposta una condizione finale esplicita e verificabile: Talos controlla l’esito dopo ogni turno e continua finché raggiunta, impossibile, interrotta o in errore. max_rounds opzionale limita le continuazioni; 0 non impone un limite. status, pause e clear gestiscono solo l’obiettivo della sessione.",
    schema: { type: "object", properties: { action: { type: "string", enum: ["set", "status", "pause", "resume", "clear"] }, condition: { type: "string" }, max_rounds: { type: "integer", minimum: 0 } }, required: ["action"] },
    handler: async (input, ctx) => {
      if (!ctx.sessionDir || !ctx.sessionId) return { output: "Goal senza sessione", isError: true };
      const store = new GoalStore(ctx.sessionDir, ctx.sessionId), action = String(input["action"]);
      if (action === "status") return JSON.stringify(store.read() ?? null);
      if (!await ctx.confirm("goal", `${action}: ${input["condition"] ?? "obiettivo corrente"}`, ctx.signal)) return { output: "Goal non autorizzato", isError: true };
      ctx.signal.throwIfAborted();
      if (action === "pause") store.pause(); else if (action === "resume") store.resume(); else if (action === "clear") store.clear(); else if (action === "set") {
        const goal = store.set(String(input["condition"] ?? ""), Number(input["max_rounds"] ?? 0)); runtimeEvents.publish(ctx.sessionId, "goal", { goalId: goal.id, condition: goal.condition });
      } else return { output: "Azione goal non valida", isError: true };
      return JSON.stringify(store.read() ?? null);
    },
  }, true);
}
