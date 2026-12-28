import { watch } from "node:fs";
import { realpath } from "node:fs/promises";
import { resolve } from "node:path";
import { isInside } from "./path-inside.js";
import { randomUUID } from "node:crypto";
import { shipGuard } from "./ship-guard.js";
import { errorText } from "./values.js";
import { backgroundManager } from "./background.js";
import { runtimeEvents } from "./runtime-events.js";
import { invokeToolCall } from "./tool-executor.js";
import type { ToolContext } from "./types.js";
import { McpWebSocket } from "../mcp/websocket.js";

export interface MonitorStatus { readonly id: string; readonly sessionId: string; readonly source: string; readonly deadline: number; status: "running" | "stopped" | "completed"; shell?: string; events: number }
class MonitorManager {
  private readonly entries = new Map<string, { state: MonitorStatus; close(): void }>();
  list(sessionId: string): readonly MonitorStatus[] { return [...this.entries.values()].filter(item => item.state.sessionId === sessionId).map(item => ({ ...item.state })); }
  stop(id: string, sessionId: string): void { const entry = this.entries.get(id); if (!entry || entry.state.sessionId !== sessionId) throw new Error("Monitor non appartenente alla sessione"); entry.close(); runtimeEvents.discard(sessionId, event => event.source === "monitor" && (event.data as Record<string, unknown>)["id"] === id); }
  stopSession(sessionId: string): void { shipGuard.release(sessionId); for (const entry of this.entries.values()) if (entry.state.sessionId === sessionId) this.stop(entry.state.id, sessionId); }
  follow(sessionId: string, source: string, work: (emit: (data: Record<string, unknown>) => void, signal: AbortSignal) => Promise<void>): MonitorStatus {
    const active = this.list(sessionId).filter(entry => entry.status === "running"), known = active.find(entry => entry.source === source);
    if (known) return known;
    if (active.length >= 10) throw new Error("Massimo 10 monitor attivi nella sessione");
    const state: MonitorStatus = { id: "monitor-" + randomUUID().slice(0, 8), sessionId, source, deadline: 0, status: "running", events: 0 }, controller = new AbortController();
    const close = () => { if (state.status === "running") { state.status = "stopped"; controller.abort(); } };
    const emit = (data: Record<string, unknown>) => { if (state.status === "running") { state.events++; runtimeEvents.publish(sessionId, "monitor", { id: state.id, data }); } };
    this.entries.set(state.id, { state, close });
    void work(emit, controller.signal).catch(error => emit({ error: errorText(error).slice(0, 500) })).finally(() => { if (state.status === "running") state.status = "completed"; });
    return { ...state };
  }
  async start(input: Readonly<Record<string, unknown>>, ctx: ToolContext, options: { sessionLifetime?: boolean } = {}): Promise<MonitorStatus> {
    if (!ctx.sessionId) throw new Error("Monitor senza sessione");
    const command = typeof input["command"] === "string" ? input["command"] : "", path = typeof input["path"] === "string" ? input["path"] : "", ws = typeof input["ws"] === "string" ? input["ws"] : "";
    if ([command, path, ws].filter(Boolean).length !== 1) throw new Error("Indica esattamente una sorgente: command, path o ws");
    const seconds = Number(input["timeout_seconds"] ?? 300);
    if (!Number.isFinite(seconds) || seconds < 1 || seconds > 1800) throw new Error("Durata monitor: 1–1800 secondi");
    if (this.list(ctx.sessionId).filter(entry => entry.status === "running").length >= 10) throw new Error("Massimo 10 monitor attivi nella sessione");
    const state: MonitorStatus = { id: "monitor-" + randomUUID().slice(0, 8), sessionId: ctx.sessionId, source: command || path || ws, deadline: options.sessionLifetime ? 0 : Date.now() + seconds * 1000, status: "running", events: 0 };
    const cleanup: (() => void)[] = [], filter = String(input["contains"] ?? "");
    const close = () => { if (state.status !== "running") return; state.status = "stopped"; for (const fn of cleanup) { try { fn(); } catch {} }
      if (state.shell && backgroundManager.get(state.shell)?.sessionId === ctx.sessionId) backgroundManager.kill(state.shell); };
    const emit = (data: string | Record<string, unknown>) => {
      if (state.status !== "running") return;
      if (typeof data === "string" && filter && !data.includes(filter)) return;
      state.events++; runtimeEvents.publish(state.sessionId, "monitor", { id: state.id, data: typeof data === "string" ? data.slice(0, 8000) : data });
      if (state.events >= 1000) close();
    };
    for (const [id, entry] of this.entries) if (this.entries.size >= 500 && entry.state.status !== "running") this.entries.delete(id);
    this.entries.set(state.id, { state, close });
    const deadline = options.sessionLifetime ? undefined : setTimeout(() => { emit({ status: "deadline", message: "Monitor terminato al limite configurato" }); close(); }, seconds * 1000); deadline?.unref(); cleanup.push(() => { if (deadline) clearTimeout(deadline); });
    try {
      if (command) {
        const before = new Set(backgroundManager.snapshots(ctx.sessionId).map(task => task.id));
        const belongs = (id: string) => { const task = backgroundManager.get(id); if (!state.shell && task && task.sessionId === ctx.sessionId && task.command === command && !before.has(id)) state.shell = id; return state.shell === id; };
        cleanup.push(backgroundManager.onOutput((task, chunk) => { if (belongs(task.id)) emit(chunk); }));
        cleanup.push(backgroundManager.onFinish(task => { if (belongs(task.id)) { emit({ status: task.status, exitCode: task.exitCode }); close(); state.status = "completed"; } }));
        const result = await invokeToolCall({ type: "tool_call", id: randomUUID(), name: "bash", input: { command, background: true, yield_time_ms: 0, background_timeout_seconds: options.sessionLifetime ? 0 : seconds, description: state.id } }, ctx);
        if (result.isError) throw new Error(result.output);
        for (const task of backgroundManager.snapshots(ctx.sessionId)) belongs(task.id);
        if (!state.shell) throw new Error("La shell del monitor non è stata avviata");
      } else if (path) {
        const target = await realpath(resolve(ctx.cwd, path)), roots = await Promise.all([ctx.cwd, ...ctx.fsRoots ?? []].map(root => realpath(root)));
        if (!roots.some(root => isInside(root, target))) throw new Error("Monitor fuori dalle radici autorizzate");
        if (!await ctx.confirm("monitor_file", `${target} · ${seconds}s`, ctx.signal)) throw new Error("Monitor non autorizzato"); ctx.signal.throwIfAborted();
        const watcher = watch(target, { persistent: false }, (event, file) => emit({ event, path: file?.toString() ?? target })); watcher.on("error", error => { emit({ error: error.message }); close(); }); cleanup.push(() => watcher.close());
      } else {
        const url = new URL(ws); if (!["ws:", "wss:"].includes(url.protocol) || url.username || url.password) throw new Error("URL WebSocket non valido");
        if (!await ctx.confirm("monitor_websocket", `${url.href} · ${seconds}s`, ctx.signal)) throw new Error("Monitor non autorizzato"); ctx.signal.throwIfAborted();
        const controller = new AbortController(), socket = new McpWebSocket(text => emit(text), () => { emit({ status: "disconnected" }); close(); });
        cleanup.push(() => { controller.abort(); socket.close(); }); await socket.connect(url.href, {}, controller.signal);
      }
      return { ...state };
    } catch (error) { close(); throw error; }
  }
}
export const monitors = new MonitorManager();
