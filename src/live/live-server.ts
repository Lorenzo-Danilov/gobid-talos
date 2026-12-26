import { errorText } from "../core/values.js";
import { createServer, type Server, type Socket } from "node:net";
import { chmodSync } from "node:fs";
import { liveBridgeRequest } from "./live-bridge.js";
import { lastReply } from "./live-conversation.js";
import { renderFrame } from "./live-frame.js";
import { liveInputRefusal, liveKeySequence, type LiveHost, type LiveRequest, type LiveResponse, type LiveTurnEnd } from "./live-protocol.js";
import { isLimitKind, LIMIT_KINDS } from "../core/run-limits.js";

const MAX_LINE = 1_000_000;
const START_GRACE_MS = 2500;
const DEFAULT_WAIT_MS = 10 * 60_000;
const MAX_WAIT_MS = 60 * 60_000;
const POLL_MS = 400;
const SETTLE_STEP_MS = 20;
const SETTLE_QUIET_MS = 120;
const SETTLE_FIRST_CHANGE_MS = 750;
const SETTLE_CAP_MS = 1000;

interface Waiter {
  readonly tab: string | undefined;
  readonly text: string | undefined;
  readonly since: number;
  started: boolean;
  readonly resolve: (end: LiveTurnEnd | undefined) => void;
}

export interface LiveServerOptions {
  readonly token: string;
  readonly now?: () => number;
  readonly settle?: { readonly quietMs: number; readonly firstChangeMs: number; readonly capMs: number };
}

function text(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function waitMs(value: unknown): number {
  const seconds = typeof value === "number" && Number.isFinite(value) ? value : DEFAULT_WAIT_MS / 1000;
  return Math.max(0, Math.min(MAX_WAIT_MS, Math.round(seconds * 1000)));
}

export class LiveControlServer {
  private server?: Server;
  private readonly sockets = new Set<Socket>();
  private readonly subscribers = new Set<Socket>();
  private running = new Map<string, boolean>();
  private waiters = new Set<Waiter>();
  private unsubscribe?: () => void;
  private timer?: ReturnType<typeof setInterval>;
  private readonly now: () => number;

  constructor(private readonly host: LiveHost, private readonly options: LiveServerOptions) {
    this.now = options.now ?? Date.now;
    this.running = this.snapshot();
    this.unsubscribe = host.subscribe(() => this.observe());
  }

  async listen(path: string): Promise<void> {
    const server = createServer(socket => this.accept(socket));
    this.server = server;
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(path, () => { server.off("error", reject); resolve(); });
    });
    if (!path.startsWith("\\\\")) { try { chmodSync(path, 0o600); } catch { } }
    server.unref();
    this.timer = setInterval(() => this.observe(), POLL_MS);
    this.timer.unref();
  }

  close(): void {
    this.unsubscribe?.(); this.unsubscribe = undefined;
    if (this.timer) clearInterval(this.timer);
    for (const waiter of this.waiters) waiter.resolve(undefined);
    this.waiters = new Set();
    for (const socket of this.sockets) socket.destroy();
    this.server?.close();
  }

  private accept(socket: Socket): void {
    this.sockets.add(socket);
    let authorized = false, pending = "";
    socket.setEncoding("utf8");
    socket.on("close", () => { this.sockets.delete(socket); this.subscribers.delete(socket); });
    socket.on("error", () => socket.destroy());
    socket.on("data", (chunk: string) => {
      pending += chunk;
      if (pending.length > MAX_LINE) { socket.destroy(); return; }
      let index: number;
      while ((index = pending.indexOf("\n")) >= 0) {
        const line = pending.slice(0, index).trim();
        pending = pending.slice(index + 1);
        if (!line) continue;
        let request: LiveRequest;
        try { request = JSON.parse(line) as LiveRequest; } catch { socket.destroy(); return; }
        if (!authorized) {
          if (request.method !== "hello" || request.params?.["token"] !== this.options.token) { this.reply(socket, { id: request.id, error: "unauthorized" }); socket.destroy(); return; }
          authorized = true;
          this.reply(socket, { id: request.id, result: { ok: true } });
          continue;
        }
        if (request.method === "subscribe") { this.subscribers.add(socket); this.reply(socket, { id: request.id, result: { ok: true } }); continue; }
        void this.handle(request).then(result => this.reply(socket, { id: request.id, result }),
          (error: unknown) => this.reply(socket, { id: request.id, error: errorText(error) }));
      }
    });
  }

  private reply(socket: Socket, message: LiveResponse | LiveTurnEnd): void {
    if (!socket.destroyed) socket.write(JSON.stringify(message) + "\n");
  }

  private snapshot(): Map<string, boolean> {
    return new Map(this.host.state().tabs.map(tab => [tab.id, tab.running]));
  }

  private turnEnd(tab: string): LiveTurnEnd {
    const title = this.host.state().tabs.find(entry => entry.id === tab)?.title ?? tab;
    return { event: "turn_end", tab, title, reply: lastReply(this.host.read(tab, 40) ?? []), at: this.now() };
  }

  observe(): void {
    const next = this.snapshot(), previous = this.running;
    this.running = next;
    for (const [tab, running] of next) {
      if (running) for (const waiter of this.waiters) if (!waiter.tab || waiter.tab === tab) waiter.started = true;
      if (running || !previous.get(tab)) continue;
      const end = this.turnEnd(tab);
      for (const socket of this.subscribers) this.reply(socket, end);
      for (const waiter of [...this.waiters]) if (this.satisfied(waiter, tab)) this.settle(waiter, end);
    }
    for (const waiter of [...this.waiters]) {
      if (waiter.started || this.now() - waiter.since < START_GRACE_MS) continue;
      const tab = waiter.tab ?? this.host.state().viewed;
      if (!next.get(tab)) this.settle(waiter, this.turnEnd(tab));
    }
  }

  private satisfied(waiter: Waiter, tab: string): boolean {
    if (waiter.tab && waiter.tab !== tab) return false;
    if (!waiter.text || waiter.text.startsWith("/")) return true;
    const needle = waiter.text.trim();
    return (this.host.read(tab, 200) ?? []).some(message => message.role === "user" && message.text.includes(needle));
  }

  private settle(waiter: Waiter, end: LiveTurnEnd | undefined): void {
    if (!this.waiters.has(waiter)) return;
    const next = new Set(this.waiters); next.delete(waiter); this.waiters = next;
    waiter.resolve(end);
  }

  private async settledScreen(before: string): Promise<{ readonly lines: readonly string[]; readonly panelOpen: boolean; readonly waitingForUser: boolean }> {
    const limits = this.options.settle ?? { quietMs: SETTLE_QUIET_MS, firstChangeMs: SETTLE_FIRST_CHANGE_MS, capMs: SETTLE_CAP_MS };
    const start = Date.now();
    let lines = this.host.screen(), last = lines.join("\n"), changedAt = last === before ? 0 : start;
    for (;;) {
      const now = Date.now();
      if (now - start >= limits.capMs) break;
      if (changedAt ? now - changedAt >= limits.quietMs : now - start >= limits.firstChangeMs) break;
      await new Promise(resolve => setTimeout(resolve, SETTLE_STEP_MS));
      lines = this.host.screen();
      const current = lines.join("\n");
      if (current !== last) { last = current; changedAt = Date.now(); }
    }
    const state = this.host.state();
    return { lines, panelOpen: Boolean(state.panelOpen), waitingForUser: state.waitingForUser };
  }

  private wait(tab: string | undefined, sent: string | undefined, ms: number, cancel?: (stop: () => void) => void): Promise<LiveTurnEnd | undefined> {
    return new Promise(resolve => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const waiter: Waiter = { tab, text: sent, since: this.now(), started: !sent && (tab ? !!this.running.get(tab) : [...this.running.values()].some(Boolean)),
        resolve: end => { if (timer) clearTimeout(timer); resolve(end); } };
      this.waiters = new Set(this.waiters).add(waiter);
      cancel?.(() => this.settle(waiter, undefined));
      timer = setTimeout(() => this.settle(waiter, undefined), ms);
      timer.unref?.();
    });
  }

  private tab(value: unknown): string {
    const tab = text(value)?.trim();
    const state = this.host.state();
    if (!tab) return state.viewed;
    const byIndex = /^[1-9]$/.test(tab) ? state.tabs[Number(tab) - 1]?.id : undefined;
    const found = byIndex ?? state.tabs.find(entry => entry.id === tab || entry.title === tab)?.id;
    if (!found) throw new Error(`tab not found: ${tab}`);
    return found;
  }

  async handle(request: LiveRequest): Promise<unknown> {
    const params = request.params ?? {};
    switch (request.method) {
      case "state": return this.host.state();
      case "read": {
        const tab = this.tab(params["tab"]);
        return { tab, messages: this.host.read(tab, typeof params["limit"] === "number" ? params["limit"] : 20) ?? [] };
      }
      case "send": {
        const tab = this.tab(params["tab"]), message = text(params["text"]) ?? "";
        const refusal = liveInputRefusal(message);
        if (refusal) throw new Error(`input refused: ${refusal}`);
        const slash = message.trim().startsWith("/");
        let stopWaiting = (): void => {};
        const waiting = params["wait"] === false ? undefined : this.wait(tab, message.trim(), waitMs(params["timeout_s"]), stop => { stopWaiting = stop; });
        const before = this.host.screen().join("\n");
        const result = this.host.submit(tab, message, text(params["origin"]) ?? "");
        if (!result.ok) { stopWaiting(); throw new Error(result.error); }
        if (slash) {
          const screen = await this.settledScreen(before);
          if (screen.panelOpen || screen.waitingForUser || !waiting) { stopWaiting(); return { tab, sent: true, ...screen }; }
        }
        if (!waiting) return { tab, sent: true };
        const end = await waiting;
        return end ? { tab, sent: true, finished: true, reply: end.reply } : { tab, sent: true, finished: false, running: !!this.running.get(tab) };
      }
      case "wait": {
        const tab = params["tab"] === undefined ? undefined : this.tab(params["tab"]);
        const busy = tab ? !!this.running.get(tab) : [...this.running.values()].some(Boolean);
        if (!busy) return { finished: true, idle: true, ...(tab ? { tab, reply: lastReply(this.host.read(tab, 40) ?? []) } : {}) };
        const end = await this.wait(tab, undefined, waitMs(params["timeout_s"]));
        return end ? { finished: true, tab: end.tab, title: end.title, reply: end.reply } : { finished: false };
      }
      case "view": {
        const tab = this.tab(params["tab"]);
        if (!this.host.view(tab)) throw new Error("the interface is busy: close the open panel first");
        return { tab };
      }
      case "new_chat": return { tab: await this.host.newChat() };
      case "resume": {
        const id = text(params["session_id"])?.trim();
        if (!id) throw new Error("session_id required");
        return { tab: await this.host.resume(id) };
      }
      case "close": {
        const tab = this.tab(params["tab"]);
        if (!this.host.close(tab)) throw new Error("tab not closable");
        return { closed: tab };
      }
      case "stop": {
        const tab = this.tab(params["tab"]);
        return { tab, stopped: this.host.stop(tab) };
      }
      case "saved": return { sessions: this.host.saved() };
      case "commands": return { commands: this.host.commands() };
      case "workflows": {
        const tab = this.tab(params["tab"]);
        if (!this.host.workflows) throw new Error("workflows not supported by this terminal");
        return { tab, ...this.host.workflows(tab) };
      }
      case "workflow_run": {
        const tab = this.tab(params["tab"]), line = text(params["text"])?.trim();
        if (!line) throw new Error("text required: /workflow:<nome> [input=valore…]");
        const bridged = liveBridgeRequest(request.id, line, tab, Boolean(this.host.state().panelOpen));
        if (bridged) return this.handle(bridged);
        if (!this.host.runWorkflow) throw new Error("workflows not supported by this terminal");
        return { tab, ...(await this.host.runWorkflow(tab, line)) };
      }
      case "schedules": {
        const tab = this.tab(params["tab"]), found = this.host.schedules?.(tab);
        if (!found) throw new Error("schedules not supported by this terminal");
        return { tab, ...found };
      }
      case "schedule_request": {
        const tab = this.tab(params["tab"]);
        if (!this.host.requestSchedule) throw new Error("schedules not supported by this terminal");
        return { tab, request: this.host.requestSchedule(tab, params) };
      }
      case "side": {
        const side = this.host.side?.(this.tab(params["tab"]));
        if (!side) throw new Error("side panel not supported by this terminal");
        return side;
      }
      case "limit": {
        const kind = params["kind"], value = params["value"] ?? null;
        if (!this.host.limit) throw new Error("limits not supported by this terminal");
        if (!isLimitKind(kind)) throw new Error(`kind must be one of: ${LIMIT_KINDS.join(", ")}`);
        if (value !== null && typeof value !== "number") throw new Error("value must be a number, or null to remove the limit");
        return { limits: await this.host.limit(this.tab(params["tab"]), kind, value) };
      }
      case "panel": {
        const state = this.host.state();
        return { ...renderFrame(this.host.frame()), panel_open: Boolean(state.panelOpen), waiting: state.waitingForUser };
      }
      case "memories": return this.host.memories(text(params["name"])?.trim() || undefined, text(params["query"])?.trim() || undefined);
      case "models": return this.host.models(params["refresh"] === true);
      case "vault": return { names: this.host.vault(), note: "values are never exposed; /voult opens the panel where the user types them" };
      case "screen": return { lines: this.host.screen() };
      case "frame": return this.host.frame();
      case "keys": {
        const keys = Array.isArray(params["keys"]) ? params["keys"] : [];
        const sequence = liveKeySequence(keys);
        if (!sequence) throw new Error("invalid keys");
        const before = this.host.screen().join("\n");
        const result = this.host.keys(sequence);
        if (!result.ok) throw new Error(result.error);
        return this.settledScreen(before);
      }
      default: throw new Error(`unknown method: ${request.method}`);
    }
  }
}
