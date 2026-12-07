import { appendSessionObserved } from "../core/session-append.js";
import * as readline from "node:readline";
import { stdin, stdout } from "node:process";
import type { AgentDeps } from "../core/agent.js";
import { runTurn } from "../core/agent.js";
import { createUserInbox, type UserInbox } from "../core/user-inbox.js";
import { executeUserShell, parseShellInput } from "../core/user-shell.js";
import type { AgentEvent } from "../core/types.js";
import { listSessions } from "../core/session.js";
import { normalizeMcpToolResult, textFromMcpToolResult } from "../mcp/protocol.js";


type RpcRequest =
  | { readonly id: string; readonly type: "prompt"; readonly text: string }
  | {
      readonly id: string;
      readonly type: "bash";
      readonly command: string;
      readonly excludeFromContext?: boolean;
    }
  | { readonly id: string; readonly type: "abort"; readonly target?: string }
  | { readonly id: string; readonly type: "send"; readonly text: string; readonly messageId?: string }
  | { readonly id: string; readonly type: "ping" }
  | { readonly id: string; readonly type: "capabilities" }
  | { readonly id: string; readonly type: "sessions" };

type RpcEvent =
  | AgentEvent
  | { readonly type: "pong" }
  | { readonly type: "queued"; readonly position: number }
  | { readonly type: "aborted"; readonly target: string }
  | { readonly type: "accepted"; readonly messageId: string; readonly target: string }
  | { readonly type: "capabilities"; readonly capabilities: unknown; readonly protocol: RpcProtocolInfo }
  | { readonly type: "sessions"; readonly sessions: unknown }
  | { readonly type: "error"; readonly message: string; readonly code?: string };

export interface RpcProtocolInfo {
  readonly name: "gobidgroup.talos-rpc";
  readonly version: 2;
  readonly requests: readonly string[];
  readonly singleFlight: true;
}

export const RPC_PROTOCOL: RpcProtocolInfo = Object.freeze({
  name: "gobidgroup.talos-rpc",
  version: 2,
  requests: Object.freeze(["prompt", "send", "bash", "abort", "ping", "capabilities", "sessions"]) as readonly string[],
  singleFlight: true,
});

interface PendingJob {
  readonly id: string;
  readonly run: (signal: AbortSignal) => Promise<void>;
  cancelled: boolean;
}

export class RpcTurnQueue {
  private readonly queue: PendingJob[] = [];
  private current: { readonly id: string; readonly controller: AbortController } | null = null;
  private draining = false;

  constructor(private readonly onQueued?: (id: string, position: number) => void) {}

  get runningId(): string | null {
    return this.current?.id ?? null;
  }

  get depth(): number {
    return this.queue.length + (this.current ? 1 : 0);
  }

  push(id: string, run: (signal: AbortSignal) => Promise<void>): void {
    const job: PendingJob = { id, run, cancelled: false };
    this.queue.push(job);
    if (this.current || this.queue.length > 1) this.onQueued?.(id, this.depth - 1);
    void this.drain();
  }

  abort(target?: string): string | null {
    if (this.current && (target === undefined || this.current.id === target)) {
      const id = this.current.id;
      this.current.controller.abort();
      return id;
    }
    if (target === undefined) return null;
    const job = this.queue.find((j) => j.id === target && !j.cancelled);
    if (!job) return null;
    job.cancelled = true;
    return job.id;
  }

  private async drain(): Promise<void> {
    if (this.draining) return;
    this.draining = true;
    try {
      for (;;) {
        const job = this.queue.shift();
        if (!job) return;
        if (job.cancelled) continue;
        const controller = new AbortController();
        this.current = { id: job.id, controller };
        try {
          await job.run(controller.signal);
        } catch {
        } finally {
          this.current = null;
        }
      }
    } finally {
      this.draining = false;
    }
  }
}

export function startRpc(
  agent: AgentDeps,
  opts: { autoApprove: boolean },
): void {
  const rl = readline.createInterface({ input: stdin });
  const emit = (id: string | null, event: RpcEvent) => {
    stdout.write(JSON.stringify({ id, event }) + "\n");
  };
  const queue = new RpcTurnQueue((id, position) => emit(id, { type: "queued", position }));
  const confirm = async () => opts.autoApprove;
  let activeInbox: UserInbox | null = null;

  rl.on("line", (raw) => {
    if (!raw.trim()) return;
    let req: RpcRequest;
    try {
      req = JSON.parse(raw) as RpcRequest;
    } catch {
      emit(null, { type: "error", message: "json non valido", code: "RPC_BAD_JSON" });
      return;
    }
    const id = typeof req.id === "string" && req.id ? req.id : null;
    if (!id) {
      emit(null, { type: "error", message: "id richiesta mancante", code: "RPC_BAD_REQUEST" });
      return;
    }

    switch (req.type) {
      case "ping":
        emit(id, { type: "pong" });
        return;
      case "capabilities":
        emit(id, { type: "capabilities", capabilities: RPC_PROTOCOL, protocol: RPC_PROTOCOL });
        emit(id, { type: "done" });
        return;
      case "sessions": {
        try {
          emit(id, { type: "sessions", sessions: listSessions(agent.config.sessionDir) });
          emit(id, { type: "done" });
        } catch (err) {
          emit(id, { type: "error", message: (err as Error).message, code: "RPC_SESSIONS" });
        }
        return;
      }
      case "abort": {
        const target = queue.abort(req.target);
        if (target) emit(id, { type: "aborted", target });
        else emit(id, { type: "error", message: "nessun turno da interrompere", code: "RPC_NOT_RUNNING" });
        return;
      }
      case "bash": {
        const request = req;
        queue.push(id, (signal) => runBash(agent, request, confirm, signal, (e) => emit(id, e)));
        return;
      }
      case "send": {
        const text = String(request_text(req));
        if (!text.trim()) {
          emit(id, { type: "error", message: "messaggio vuoto", code: "RPC_BAD_REQUEST" });
          return;
        }
        const target = queue.runningId;
        if (!target || !activeInbox) {
          emit(id, { type: "error", message: "nessun turno in corso", code: "RPC_NOT_RUNNING" });
          return;
        }
        const messageId = activeInbox.push(text, typeof req.messageId === "string" ? req.messageId : undefined);
        emit(id, { type: "accepted", messageId, target });
        emit(id, { type: "done" });
        return;
      }
      case "prompt": {
        const text = String(request_text(req));
        if (!text.trim()) {
          emit(id, { type: "error", message: "prompt vuoto", code: "RPC_BAD_REQUEST" });
          return;
        }
        const shell = parseShellInput(text);
        queue.push(id, async (signal) => {
          if (signal.aborted) {
            emit(id, { type: "error", message: "interrotto", code: "RPC_ABORTED" });
            return;
          }
          let input = text;
          if (shell) {
            const ran = await executeUserShell(agent, shell.command, (event) => emit(id, event), signal);
            if (!ran) { emit(id, { type: "done" }); return; }
            if (signal.aborted) { emit(id, { type: "error", message: "interrotto", code: "RPC_ABORTED" }); return; }
            input = ran.message;
          }
          let finished = false;
          const inbox = createUserInbox();
          activeInbox = inbox;
          await runTurn(
            { ...agent, confirm, inbox },
            input,
            (event) => {
              if (event.type === "done" || event.type === "error") finished = true;
              emit(id, event);
            },
            signal,
          ).finally(() => {
            if (activeInbox === inbox) activeInbox = null;
          });
          if (!finished) emit(id, { type: "done" });
        });
        return;
      }
      default:
        emit(id, { type: "error", message: `richiesta sconosciuta: ${String((req as { type?: unknown }).type)}`, code: "RPC_UNKNOWN_TYPE" });
    }
  });
}

function request_text(req: { readonly text?: unknown }): string {
  return typeof req.text === "string" ? req.text : "";
}

async function runBash(
  agent: AgentDeps,
  req: { command: string; excludeFromContext?: boolean },
  confirm: () => Promise<boolean>,
  signal: AbortSignal,
  emit: (event: RpcEvent) => void,
): Promise<void> {
  const tool = agent.tools.get("bash");
  if (!tool) {
    emit({ type: "error", message: "strumento bash non disponibile", code: "RPC_NO_TOOL" });
    return;
  }
  const call = { type: "tool_call" as const, id: `bash-${Date.now().toString(36)}`, name: "bash", input: { command: req.command } };
  emit({ type: "tool_call", call });
  let output: string;
  let isError = false;
  try {
    const handled = await tool.handler({ command: req.command }, { cwd: agent.config.cwd, signal, confirm });
    output = textFromMcpToolResult(normalizeMcpToolResult(handled));
  } catch (err) {
    output = `eccezione: ${(err as Error).message}`;
    isError = true;
  }
  const result = { type: "tool_result" as const, callId: call.id, output, isError };
  emit({ type: "tool_result", result });
  if (req.excludeFromContext === false) {
    const context=agent.createExtensionToolContext?.(signal)??{cwd:agent.config.cwd,tools:agent.tools,sessionId:agent.session.id,signal,confirm,env:agent.env,fsRoots:agent.fsRoots,filePolicy:agent.filePolicy};
    await appendSessionObserved(agent.session,{ role: "user", content: [{ type: "text", text: `$ ${req.command}` }] },context,{door:"command"});
    await appendSessionObserved(agent.session,{ role: "tool", content: [result] },context,{door:"tool-result"});
  }
  emit({ type: "done" });
}
