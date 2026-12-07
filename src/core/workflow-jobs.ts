import { randomUUID } from "node:crypto";
import type { ToolContext } from "./types.js";
import { runWorkflow, type SavedWorkflow } from "./workflows.js";
import { runtimeEvents } from "./runtime-events.js";
export interface WorkflowJob { readonly id: string; readonly sessionId: string; readonly name: string; readonly startedAt: number; status: "running" | "completed" | "failed" | "paused" }
class WorkflowJobs {
  private readonly entries = new Map<string, { job: WorkflowJob; controller: AbortController }>();
  list(sessionId: string): readonly WorkflowJob[] { return [...this.entries.values()].filter(entry => entry.job.sessionId === sessionId).map(entry => ({ ...entry.job })); }
  stop(id: string, sessionId: string): void { const entry = this.entries.get(id); if (!entry || entry.job.sessionId !== sessionId) throw new Error("Workflow non appartenente alla sessione"); entry.controller.abort(); }
  stopSession(sessionId: string): void { for (const entry of this.entries.values()) if (entry.job.sessionId === sessionId && entry.job.status === "running") entry.controller.abort(); }
  start(workflow: SavedWorkflow, args: string, ctx: ToolContext, executeAgent: Parameters<typeof runWorkflow>[3], options: Parameters<typeof runWorkflow>[4] = {}): WorkflowJob {
    if (!ctx.sessionId) throw new Error("Workflow senza sessione");
    if (this.list(ctx.sessionId).filter(job => job.status === "running").length >= 4 || [...this.entries.values()].filter(entry => entry.job.status === "running").length >= 16) throw new Error("Limite workflow in esecuzione raggiunto");
    const id = options.resumeId ?? randomUUID(), controller = new AbortController();
    if (this.entries.get(id)?.job.status === "running") throw new Error("Workflow già in esecuzione");
    for (const [id, entry] of this.entries) if (this.entries.size >= 200 && entry.job.status !== "running") this.entries.delete(id);
    const job: WorkflowJob = { id, sessionId: ctx.sessionId, name: workflow.name, startedAt: Date.now(), status: "running" }; this.entries.set(id, { job, controller });
    void runWorkflow(workflow, args, { ...ctx, signal: controller.signal }, executeAgent, { ...options, runId: id }).then(result => {
      job.status = "completed"; runtimeEvents.publish(job.sessionId, "workflow", { id, name: job.name, status: job.status, result: (JSON.stringify(result.result) ?? "null").slice(0, 48000), retrieve: "workflow action=runs" });
    }).catch(error => {
      job.status = controller.signal.aborted ? "paused" : "failed";
      runtimeEvents.publish(job.sessionId, "workflow", { id, name: job.name, status: job.status, error: String(error).slice(0, 8000) });
    });
    return { ...job };
  }
}
export const workflowJobs = new WorkflowJobs();
