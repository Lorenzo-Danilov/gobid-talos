import { backgroundManager, type BackgroundManager } from "../core/background.js";
import type { Tool } from "../core/types.js";

export function createProcessMonitor(manager: BackgroundManager = backgroundManager): Tool {
  return {
    name: "process_monitor",
    description: "Inspect shell processes started by Talos in this session, in foreground or background. Returns id, pid, command, cwd, status, elapsed time, exit code and bounded output. Read-only; to stop a shell use process_stop with its id. Optional wait_seconds waits locally for completion; use a snapshot for persistent servers, not repeated polling. Processes outside Talos and processes from previous Talos instances are not tracked.",
    schema: { type: "object", properties: {
      id: { type: "string", description: "Process id such as shell1; omit to list all processes in this session" },
      wait_seconds: { type: "number", minimum: 0, maximum: 30, description: "Optional bounded wait for completion, requires id" },
      max_chars: { type: "integer", minimum: 100, maximum: 20000, description: "Maximum output characters per process, default 4000" },
    } },
    handler: async (input, ctx) => {
      const id = input["id"];
      const wait = input["wait_seconds"] ?? 0;
      const chars = input["max_chars"] ?? 4000;
      if (id !== undefined && (typeof id !== "string" || !id.trim())
        || typeof wait !== "number" || !Number.isFinite(wait) || wait < 0 || wait > 30
        || typeof chars !== "number" || !Number.isInteger(chars) || chars < 100 || chars > 20000
        || wait > 0 && !id) return { output: "Invalid process monitor arguments.", isError: true };
      const canonicalId = typeof id === "string" ? manager.get(id)?.id ?? id : undefined;
      const scoped = () => manager.snapshots(ctx.sessionId).filter(task => !canonicalId || task.id === canonicalId);
      if (id && !scoped().length) return { output: "Process not found in this session.", isError: true };
      if (id && wait > 0) await manager.waitForTask(String(id), ctx.signal, { timeoutMs: wait * 1000 });
      const processes = scoped().slice(-50).map(task => ({ ...task, output: task.output.slice(-chars),
        outputTruncated: task.output.length > chars }));
      const data = { processes, trackedOnly: true };
      return { output: JSON.stringify(data), structuredContent: data };
    },
  };
}
export const processMonitorTool = createProcessMonitor();
