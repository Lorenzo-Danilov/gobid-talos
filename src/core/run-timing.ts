import { cachePrefixAudit } from "./cache-prefix-audit.js";
import { randomUUID } from "node:crypto";
import { appendSessionRecords, type SessionRecord } from "./session-log.js";
import { validateSessionId } from "./session.js";
import type { AgentEvent, Provider } from "./types.js";

type Fields = Readonly<Record<string, unknown>>;

export class RunTiming {
  private target?: { readonly sessionDir: string; readonly sessionId: string };
  private readonly runId = randomUUID();
  private readonly started = performance.now();
  private boundary = this.started;
  private requests = 0;
  private completed = false;
  private waiting: SessionRecord[] = [];
  private readonly active = new Map<string, number>();

  constructor(sessionDir: string, sessionId: string, env: NodeJS.ProcessEnv) {
    if (/^(0|off|false)$/i.test(env["TALOS_TIMING"] ?? "")) return;
    try {
      this.target = { sessionDir, sessionId: validateSessionId(sessionId) };
      this.record("run_start", {});
    } catch { this.target = undefined; }
  }

  private record(event: string, fields: Fields): void {
    if (!this.target) return;
    if (!this.waiting.length) queueMicrotask(() => { this.flush(); });
    this.waiting.push({ type: "timing", data: { version: 1, runId: this.runId, at: Date.now(), event, ...fields } });
  }

  private flush(): void {
    const records = this.waiting;
    this.waiting = [];
    if (!this.target || !records.length) return;
    try { appendSessionRecords(this.target.sessionDir, this.target.sessionId, records); } catch { this.close(); }
  }

  private close(): void {
    this.target = undefined;
  }

  provider(provider: Provider): Provider {
    return { ...provider, id: provider.id, models: provider.models, supportsFastMode: provider.supportsFastMode, complete: async (request) => {
      const started = performance.now();
      const index = ++this.requests;
      this.record("prepare_end", { request: index, durationMs: started - this.boundary });
      this.record("provider_start", { request: index, provider: provider.id, model: request.model, effort: request.effort ?? "" });
      if (this.target) {
        try {
          const audit = cachePrefixAudit.observe(this.target.sessionDir + "\n" + this.target.sessionId, provider.id, request);
          this.record("provider_cache_prefix", { request: index, ...audit });
        } catch { }
      }
      let first = false;
      let httpAttempts = 0, transportBytes = 0, lastTransportRecord = 0, attemptStarted = started;
      const firstOutput = (kind: string, nonempty: boolean): void => {
        if (first || !nonempty) return;
        first = true;
        this.record("provider_first_output", { request: index, kind, durationMs: performance.now() - started, attempt: httpAttempts, attemptDurationMs: performance.now() - attemptStarted });
      };
      try {
        const result = await provider.complete({ ...request,
          onTransport: event => {
            if (event.phase === "attempt") {
              httpAttempts++; transportBytes = 0; attemptStarted = performance.now();
              this.record("provider_attempt", { request: index, attempt: event.attempt ?? httpAttempts });
            } else if (event.phase === "request") {
              this.record("provider_request", { request: index, attempt: event.attempt ?? httpAttempts, bytes: event.bytes ?? 0, rawBytes: event.rawBytes ?? event.bytes ?? 0 });
            } else if (event.phase === "connected") {
              this.record("provider_connected", { request: index, attempt: event.attempt ?? httpAttempts, durationMs: performance.now() - started });
            } else {
              transportBytes += event.bytes ?? 0;
              if (performance.now() - lastTransportRecord >= 30_000) {
                this.record("provider_transport", { request: index, attempt: event.attempt ?? httpAttempts, bytes: transportBytes });
                lastTransportRecord = performance.now();
              }
            }
            request.onTransport?.(event);
          },
          onDelta: delta => { firstOutput("text", Boolean(delta)); request.onDelta?.(delta); },
          onReasoning: delta => { firstOutput("reasoning", Boolean(delta)); request.onReasoning?.(delta); },
          onToolDelta: event => { firstOutput("tool", Boolean(event.delta)); request.onToolDelta?.(event); },
        });
        this.record("provider_end", { request: index, durationMs: performance.now() - started,
          stopReason: result.stopReason, calls: result.toolCalls.length, usage: result.usage, httpAttempts, transportBytes });
        return result;
      } catch (error) {
        this.record("provider_end", { request: index, durationMs: performance.now() - started,
          stopReason: request.signal.aborted ? "aborted" : "exception" });
        throw error;
      } finally { this.boundary = performance.now(); }
    } };
  }

  async wait<T>(kind: "permission" | "question", action: () => Promise<T>): Promise<T> {
    const started = performance.now();
    const id = randomUUID();
    this.record("wait_start", { kind, id });
    try {
      const result = await action();
      this.record("wait_end", { kind, id, durationMs: performance.now() - started,
        outcome: result === false || result === null ? "declined_or_unanswered" : "returned" });
      return result;
    } catch (error) {
      this.record("wait_end", { kind, id, durationMs: performance.now() - started, outcome: "exception" });
      throw error;
    }
  }

  event(event: AgentEvent): void {
    if (event.type === "done") this.completed = true;
    if (event.type === "user_message" || event.type === "workspace_message" || event.type === "team_message") this.boundary = performance.now();
    if (event.type === "tool_call") {
      const key = `${event.parentId ?? ""}:${event.call.id}`;
      this.active.set(key, performance.now());
      this.record("tool_start", { request: this.requests, id: event.call.id, parentId: event.parentId, tool: event.call.name });
    } else if (event.type === "tool_result") {
      const key = `${event.parentId ?? ""}:${event.result.callId}`;
      const started = this.active.get(key);
      this.active.delete(key);
      this.record("tool_end", { request: this.requests, id: event.result.callId, parentId: event.parentId,
        ...(started !== undefined ? { durationMs: performance.now() - started } : {}), isError: event.result.isError === true });
      if (!event.parentId) this.boundary = performance.now();
    }
  }

  finish(aborted: boolean, failed: boolean): void {
    this.record("run_end", { durationMs: performance.now() - this.started, requests: this.requests,
      outcome: aborted ? "aborted" : failed ? "exception" : this.completed ? "completed" : "incomplete",
      unfinishedTools: this.active.size });
    this.active.clear();
    this.flush();
    this.close();
  }
}
