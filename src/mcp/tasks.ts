import { mcpRoots, type McpRoot } from "./roots.js";
import { join } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { readConfigObject, updateConfigObject } from "../core/config-storage.js";
import { talosConfigDir } from "../core/env-paths.js";

import { answerInputRequests } from "./input-requests.js";
import { oneLineMessage, progressText, type McpProgress, type ProgressTracker } from "./progress.js";
import type { McpInteraction } from "./ssh-auth.js";
import { runtimeEvents } from "../core/runtime-events.js";
import { recordOrEmpty } from "../core/values.js";

type Rpc = (method: string, params: unknown, signal: AbortSignal) => Promise<unknown>;
export interface RemoteTask { readonly id: string; readonly server: string; readonly sessionId: string; status: string; message?: string; progress?: string; result?: unknown; updatedAt: number; resultFile?: string; readonly local?: true }
export interface TaskWatch { readonly tracker?: ProgressTracker; readonly show?: (text: string) => void }
export class McpTasks {
  private readonly tasks = new Map<string, RemoteTask>();
  private readonly stops = new Map<string, () => void>();
  private readonly storage?: string;
  constructor(private readonly server: string, private readonly rpc: Rpc, private readonly lifetime: AbortSignal, private readonly cwd: string, env?: NodeJS.ProcessEnv, identity = server, private readonly roots?: () => readonly McpRoot[]) {
    if (env) {
      const key = createHash("sha256").update(JSON.stringify([cwd, server, identity])).digest("hex");
      this.storage = join(talosConfigDir(env), "mcp-tasks", key);
      for (const raw of Array.isArray(readConfigObject(join(this.storage, "index.json"))["tasks"]) ? readConfigObject(join(this.storage, "index.json"))["tasks"] as unknown[] : []) {
        const task = recordOrEmpty(raw) as unknown as RemoteTask;
        if (typeof task.id === "string" && typeof task.sessionId === "string" && task.server === server && this.tasks.size < 200) this.tasks.set(task.id, { ...task, status: ["completed", "failed", "cancelled"].includes(task.status) ? task.status : task.local ? "failed" : "unknown" });
      }
    }
  }
  private persist(): void { if (this.storage) updateConfigObject(join(this.storage, "index.json"), () => ({ tasks: [...this.tasks.values()].map(({ result, ...task }) => task) })); }
  result(id: string, sessionId: string, offset = 0, limit = 24000): { text: string; offset: number; total: number } {
    const task = this.tasks.get(id); if (!task || task.sessionId !== sessionId) throw new Error("Task MCP non appartenente alla sessione");
    const value = task.resultFile && this.storage ? readConfigObject(join(this.storage, createHash("sha256").update(id).digest("hex") + ".json"))["result"] : task.result;
    const text = JSON.stringify(value ?? null); offset = Math.max(0, Math.trunc(offset)); limit = Math.max(1, Math.min(24000, Math.trunc(limit)));
    return { text: text.slice(offset, offset + limit), offset, total: text.length };
  }
  async resume(id: string, sessionId: string, interaction?: McpInteraction): Promise<void> {
    const task = this.tasks.get(id); if (!task || task.sessionId !== sessionId) throw new Error("Task MCP non appartenente alla sessione");
    if (task.status !== "unknown") throw new Error("Solo un task scollegato può essere ripreso"); task.status = "working"; this.persist();
    this.notify(task, this.poll(task, {}, interaction));
  }
  private announce(task: RemoteTask, result: unknown): void {
    runtimeEvents.publish(task.sessionId, "mcp_task", { server: this.server, taskId: task.id, status: task.status, result: JSON.stringify(result).length > 48000 ? { preview: JSON.stringify(result).slice(0, 48000), truncated: true, retrieve: "mcp_tasks action=result" } : result });
  }
  private notify(task: RemoteTask, pending: Promise<unknown>): void {
    void pending.then(result => this.announce(task, result))
      .catch(error => { if (!this.lifetime.aborted) runtimeEvents.publish(task.sessionId, "mcp_task", { server: this.server, taskId: task.id, status: "failed", error: (error as Error).message }); });
  }
  list(sessionId: string): readonly RemoteTask[] { return [...this.tasks.values()].filter(task => task.sessionId === sessionId).map(task => ({ ...task })); }
  async cancel(id: string, sessionId: string, signal: AbortSignal): Promise<void> {
    const task = this.tasks.get(id); if (!task || task.sessionId !== sessionId) throw new Error("Task MCP non appartenente alla sessione");
    if (["completed", "failed", "cancelled"].includes(task.status)) return;
    if (!task.local) await this.rpc("tasks/cancel", { taskId: id }, signal); task.status = "cancelled"; this.stops.get(id)?.(); task.updatedAt = Date.now(); this.persist(); runtimeEvents.discard(sessionId, event => event.source === "mcp_task" && (event.data as Record<string, unknown>)["taskId"] === id && (event.data as Record<string, unknown>)["server"] === this.server);
  }
  private room(): boolean {
    if (this.tasks.size >= 200) for (const [key, task] of this.tasks) if (["completed", "failed", "cancelled"].includes(task.status)) this.tasks.delete(key);
    return this.tasks.size < 200;
  }
  private keep(task: RemoteTask, completed: Record<string, unknown>): void {
    const encoded = JSON.stringify(completed);
    if (encoded.length > 8 * 1024 * 1024) throw new Error("Risultato task MCP oltre 8 MiB");
    if (this.storage) { task.resultFile = createHash("sha256").update(task.id).digest("hex") + ".json"; updateConfigObject(join(this.storage, task.resultFile), () => ({ result: completed })); }
    if (encoded.length <= 48000 || !this.storage) task.result = completed;
  }
  adopt(tool: string, pending: Promise<unknown>, sessionId: string, stop: () => void): string | undefined {
    if (!this.room()) return undefined;
    const task: RemoteTask = { id: "call-" + randomUUID().slice(0, 8), server: this.server, sessionId, status: "working", message: tool, updatedAt: Date.now(), local: true };
    this.tasks.set(task.id, task); this.stops.set(task.id, stop); this.persist();
    const settled = pending.then(result => {
      if (task.status !== "cancelled") { this.keep(task, recordOrEmpty(result)); task.status = "completed"; }
      return result;
    }).catch((error: unknown) => {
      if (task.status !== "cancelled") task.status = "failed";
      return { content: [{ type: "text", text: (error as Error).message }], isError: true };
    }).finally(() => { this.stops.delete(task.id); task.updatedAt = Date.now(); this.persist(); });
    void settled.then(result => { if (task.status !== "cancelled") this.announce(task, result); }).catch(() => {});
    return task.id;
  }
  start(answer: Record<string, unknown>, sessionId: string, background: boolean, interaction?: McpInteraction, watch: TaskWatch = {}): Promise<unknown> {
    const id = answer["taskId"];
    if (typeof id !== "string" || !id || id.length > 256 || this.tasks.has(id)) throw new Error("Task MCP non valido o duplicato");
    if (!this.room()) throw new Error("Troppi task MCP attivi");
    const task: RemoteTask = { id, server: this.server, sessionId, status: "working", updatedAt: Date.now() }; this.tasks.set(id, task); this.persist();
    const advance = (progress: McpProgress): void => { task.progress = progressText(progress); task.updatedAt = Date.now(); };
    if (watch.tracker?.latest) advance(watch.tracker.latest);
    watch.tracker?.subscribe(advance);
    const pending = this.poll(task, answer, interaction, background ? undefined : watch.show).finally(() => watch.tracker?.close());
    if (!background) return pending;
    this.notify(task, pending);
    return Promise.resolve({ content: [{ type: "text", text: `Task MCP ${id} avviato in background su ${this.server}. Usa mcp_tasks per stato o cancellazione. Il risultato arriverà automaticamente.` }], structuredContent: { taskId: id, server: this.server, status: "working" } });
  }
  private async poll(task: RemoteTask, initial: Record<string, unknown>, interaction?: McpInteraction, show?: (text: string) => void): Promise<unknown> {
    const signal = AbortSignal.any([this.lifetime, AbortSignal.timeout(24 * 60 * 60 * 1000)]), answered = new Set<string>();
    let previous = initial;
    try {
      while (true) {
        signal.throwIfAborted();
        if (task.status === "cancelled") return { content: [{ type: "text", text: "Task MCP annullato" }], isError: true };
        const result = recordOrEmpty(await this.rpc("tasks/get", { taskId: task.id }, signal));
        if (result["taskId"] !== task.id || result["resultType"] !== "complete") throw new Error("Risposta tasks/get non valida");
        if (task.status === "cancelled") return { content: [{ type: "text", text: "Task MCP annullato" }], isError: true };
        const status = String(result["status"]); task.status = status; task.updatedAt = Date.now();
        const message = typeof result["statusMessage"] === "string" ? result["statusMessage"].slice(0, 2000) : undefined;
        if (message && message !== task.message) show?.(oneLineMessage(message));
        task.message = message;
        if (status === "completed") {
          const completed = recordOrEmpty(result["result"]); if (!Array.isArray(completed["content"])) throw new Error("Risultato del task MCP non valido");
          this.keep(task, completed); this.persist(); return completed;
        }
        if (status === "failed" || status === "cancelled") { this.persist(); return { content: [{ type: "text", text: String(recordOrEmpty(result["error"])["message"] ?? task.message ?? `Task ${status}`) }], isError: true }; }
        if (status === "input_required") {
          const responses = await answerInputRequests(result["inputRequests"], { interaction, roots: () => this.roots?.() ?? mcpRoots(this.cwd), signal }, answered)
            .catch(async (error: unknown) => { await this.rpc("tasks/cancel", { taskId: task.id }, signal).catch(() => {}); throw error; });
          for (const key of Object.keys(responses)) answered.add(key);
          if (Object.keys(responses).length) await this.rpc("tasks/update", { taskId: task.id, inputResponses: responses }, signal);
        } else if (status !== "working") throw new Error("Stato task MCP non riconosciuto");
        this.persist();
        const interval = Math.max(250, Math.min(30000, Number(result["pollIntervalMs"] ?? previous["pollIntervalMs"] ?? 2000) || 2000)); previous = result;
        await new Promise<void>((resolve, reject) => {
          const abort = () => { clearTimeout(timer); reject(new Error("Monitoraggio task MCP interrotto")); };
          const timer = setTimeout(() => { signal.removeEventListener("abort", abort); resolve(); }, interval);
          signal.addEventListener("abort", abort, { once: true }); if (signal.aborted) abort();
        });
      }
    } catch (error) { if (task.status !== "cancelled") task.status = this.lifetime.aborted ? "unknown" : "failed"; task.updatedAt = Date.now(); this.persist(); throw error; }
  }
}
