import { backgroundManager, type BackgroundManager } from "../core/background.js";
import type { Tool } from "../core/types.js";

export function createProcessStop(manager: BackgroundManager = backgroundManager): Tool {
  return {
    name: "process_stop",
    description: "Stop one shell started by Talos in this conversation, foreground or background, including its child processes. Find the shell ID with process_monitor. Requires permission; cannot stop another conversation's shell or an arbitrary PID. Already finished shells are left unchanged. Use this instead of an OS kill command.",
    schema: { type: "object", properties: {
      id: { type: "string", description: "Shell ID from process_monitor or bash, such as shell1" },
    }, required: ["id"] },
    handler: async (input, ctx) => {
      ctx.signal.throwIfAborted();
      const id = typeof input["id"] === "string" ? input["id"].trim() : "";
      const task = manager.get(id);
      if (!task || task.sessionId !== ctx.sessionId)
        return { isError: true, output: "Shell not found in this conversation." };
      if (task.status !== "running") return { output: `${task.id} is already ${task.status}.` };
      if (!await ctx.confirm("process_stop", `Stop ${task.id}: ${task.description ?? task.command}`, ctx.signal))
        return { isError: true, output: "Shell stop was not authorized." };
      ctx.signal.throwIfAborted();
      if (task.status !== "running") return { output: `${task.id} is already ${task.status}.` };
      const outcome = await manager.stop(task.id);
      return outcome === "stopped" ? `terminato ${task.id}`
        : outcome === "survived" ? { isError: true, output: `${task.id}: arresto richiesto, ma alcuni processi del comando risultano ancora attivi. Verifica (porta, process_monitor) prima di riavviarlo.` }
        : { isError: true, output: `Unable to stop ${task.id}.` };
    },
  };
}

export const processStopTool = createProcessStop();
