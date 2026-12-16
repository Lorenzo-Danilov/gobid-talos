import { PassThrough } from "node:stream";
import type { TalosPermMode } from "../core/config.js";
import {
  clipToolOutput,
  commandEntries,
  isPermMode,
  permissionOptions,
  permissionTitle,
  planEntries,
  stopReasonOf,
  toolCallStart,
  type AcpStopReason,
} from "./translate.js";

export interface AcpRpcIo {
  readonly input: NodeJS.ReadableStream;
  readonly write: (line: string) => void;
}

export interface AcpOpenRequest {
  readonly cwd: string;
  readonly sessionId?: string;
}

export interface AcpOpenedTalos {
  readonly sessionId: string;
  readonly close: () => void;
}

export type AcpTalosOpener = (request: AcpOpenRequest, io: AcpRpcIo) => Promise<AcpOpenedTalos>;

export type AcpPermissionAnswer = "allow" | "allow_edits" | "reject" | "cancelled";

export interface AcpClientChannel {
  update(sessionId: string, update: Readonly<Record<string, unknown>>): void;
  requestPermission(sessionId: string, toolCall: Readonly<Record<string, unknown>>, options: ReturnType<typeof permissionOptions>): Promise<AcpPermissionAnswer>;
}

export interface AcpModelInfo {
  readonly currentModelId: string;
  readonly availableModels: readonly { readonly modelId: string; readonly name: string }[];
}

export class AcpPromptError extends Error {}

type RpcEnvelope = { readonly id: string | null; readonly event: Readonly<Record<string, unknown>> & { readonly type: string } };
type Waiter = (event: RpcEnvelope["event"]) => boolean;

const RPC_TIMEOUT_MS = 60_000;

export class AcpTalosSession {
  private readonly input = new PassThrough();
  private readonly waiters = new Map<string, Waiter>();
  private counter = 0;
  private opened: AcpOpenedTalos | null = null;
  private currentTool: string | null = null;
  private cancelled = false;
  private permMode: TalosPermMode = "normal";
  private closed = false;
  private planShown = false;

  constructor(private readonly client: AcpClientChannel) {}

  get id(): string {
    if (!this.opened) throw new Error("sessione ACP non aperta");
    return this.opened.sessionId;
  }

  get mode(): TalosPermMode {
    return this.permMode;
  }

  async open(opener: AcpTalosOpener, request: AcpOpenRequest): Promise<void> {
    this.opened = await opener(request, { input: this.input, write: (line) => this.receive(line) });
    const configured = await this.request({ type: "configure", permissions: "interactive" }, "configured");
    if (isPermMode(configured["permMode"])) this.permMode = configured["permMode"];
  }

  async models(): Promise<AcpModelInfo | null> {
    try {
      const reply = await this.request({ type: "model" }, "model_state");
      return modelInfo(reply["state"]);
    } catch {
      return null;
    }
  }

  async announceCommands(): Promise<void> {
    try {
      const reply = await this.request({ type: "commands" }, "commands");
      const commands = Array.isArray(reply["commands"]) ? reply["commands"] as { name: string; hint: string; description: string }[] : [];
      this.client.update(this.id, { sessionUpdate: "available_commands_update", availableCommands: commandEntries(commands) });
    } catch {
      return;
    }
  }

  async setMode(modeId: unknown): Promise<void> {
    if (!isPermMode(modeId)) throw new AcpPromptError(`modalita' sconosciuta: ${String(modeId)}`);
    const reply = await this.request({ type: "configure", permMode: modeId }, "configured");
    this.permMode = isPermMode(reply["permMode"]) ? reply["permMode"] : modeId;
  }

  async setModel(modelId: unknown): Promise<void> {
    if (typeof modelId !== "string" || !modelId.trim()) throw new AcpPromptError("modelId mancante");
    await this.request({ type: "model", model: modelId }, "model_state");
  }

  prompt(text: string): Promise<AcpStopReason> {
    if (!text.trim()) return Promise.reject(new AcpPromptError("prompt vuoto"));
    this.cancelled = false;
    const id = this.nextId();
    let stopReason: AcpStopReason = "end_turn";
    return new Promise<AcpStopReason>((resolve, reject) => {
      this.waiters.set(id, (event) => {
        switch (event.type) {
          case "turn_end":
            stopReason = event["refusal"] ? "refusal" : stopReasonOf(event["stopReason"]);
            return false;
          case "done":
            resolve(this.cancelled ? "cancelled" : stopReason);
            return true;
          case "error":
            if (this.cancelled || event["code"] === "RPC_ABORTED") resolve("cancelled");
            else reject(new AcpPromptError(String(event["message"] ?? "errore")));
            return true;
          default:
            this.relay(event);
            return false;
        }
      });
      this.send({ id, type: "prompt", text });
    });
  }

  cancel(): void {
    this.cancelled = true;
    this.send({ id: this.nextId(), type: "abort" });
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.input.end();
    try { this.opened?.close(); } catch { }
  }

  private relay(event: RpcEnvelope["event"]): void {
    const sessionId = this.id;
    switch (event.type) {
      case "text":
        if (typeof event["delta"] === "string" && event["delta"]) this.client.update(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: event["delta"] } });
        return;
      case "reasoning":
        if (typeof event["delta"] === "string" && event["delta"]) this.client.update(sessionId, { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: event["delta"] } });
        return;
      case "command_output":
        if (typeof event["text"] === "string" && event["text"]) this.client.update(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: event["text"] } });
        return;
      case "tool_call": {
        const call = event["call"] as { id: string; name: string; input: Record<string, unknown> } | undefined;
        if (!call?.id) return;
        this.currentTool = call.id;
        this.client.update(sessionId, { sessionUpdate: "tool_call", ...toolCallStart({ id: call.id, name: call.name, input: call.input ?? {} }) });
        return;
      }
      case "tool_result": {
        const result = event["result"] as { callId: string; output: string; isError: boolean } | undefined;
        if (!result?.callId) return;
        if (this.currentTool === result.callId) this.currentTool = null;
        this.client.update(sessionId, {
          sessionUpdate: "tool_call_update",
          toolCallId: result.callId,
          status: result.isError ? "failed" : "completed",
          content: [{ type: "content", content: { type: "text", text: clipToolOutput(String(result.output ?? "")) } }],
        });
        return;
      }
      case "plan": {
        const groups = Array.isArray(event["groups"]) ? event["groups"] as { title: string; tasks: { title: string; status: string }[] }[] : [];
        const entries = planEntries(groups);
        if (!entries.length && !this.planShown) return;
        this.planShown = entries.length > 0;
        this.client.update(sessionId, { sessionUpdate: "plan", entries });
        return;
      }
      case "perm_mode":
        if (isPermMode(event["mode"])) {
          this.permMode = event["mode"];
          this.client.update(sessionId, { sessionUpdate: "current_mode_update", currentModeId: event["mode"] });
        }
        return;
      case "permission_request":
        void this.askPermission(String(event["requestId"] ?? ""), String(event["action"] ?? ""), String(event["detail"] ?? ""));
        return;
      case "ui_request":
        void this.answerUi(event);
        return;
      case "ui_notify":
        if (event["level"] !== "info" && typeof event["message"] === "string") this.client.update(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: `\n${event["message"]}\n` } });
        return;
      default:
        return;
    }
  }

  private async askPermission(requestId: string, action: string, detail: string): Promise<void> {
    const answer = await this.client.requestPermission(this.id, this.permissionCall(requestId, action, detail), permissionOptions()).catch((): AcpPermissionAnswer => "cancelled");
    const allow = answer === "allow" || answer === "allow_edits";
    this.send({ id: this.nextId(), type: "permission", requestId, allow, ...(answer === "allow_edits" ? { mode: "acceptEdits" } : {}) });
  }

  private async answerUi(event: RpcEnvelope["event"]): Promise<void> {
    const requestId = String(event["requestId"] ?? "");
    if (event["kind"] !== "confirm") {
      this.send({ id: this.nextId(), type: "ui_response", requestId, value: null });
      return;
    }
    const options = permissionOptions().filter((option) => option.optionId !== "allow_edits");
    const answer = await this.client.requestPermission(this.id, this.permissionCall(requestId, String(event["title"] ?? ""), String(event["message"] ?? "")), options).catch((): AcpPermissionAnswer => "cancelled");
    this.send({ id: this.nextId(), type: "ui_response", requestId, value: answer === "allow" });
  }

  private permissionCall(requestId: string, action: string, detail: string): Readonly<Record<string, unknown>> {
    return {
      toolCallId: this.currentTool ?? requestId,
      title: permissionTitle(action, detail),
      ...(this.currentTool ? {} : { kind: "other", status: "pending" }),
      rawInput: { action, detail },
    };
  }

  private request(body: Readonly<Record<string, unknown>>, expected: string): Promise<RpcEnvelope["event"]> {
    const id = this.nextId();
    return new Promise((resolve, reject) => {
      let reply: RpcEnvelope["event"] | null = null;
      const timer = setTimeout(() => {
        this.waiters.delete(id);
        reject(new AcpPromptError(`timeout ${String(body["type"])}`));
      }, RPC_TIMEOUT_MS);
      timer.unref?.();
      this.waiters.set(id, (event) => {
        if (event.type === expected) reply = event;
        if (event.type === "error") {
          clearTimeout(timer);
          reject(new AcpPromptError(String(event["message"] ?? "errore")));
          return true;
        }
        if (event.type === "done") {
          clearTimeout(timer);
          if (reply) resolve(reply);
          else reject(new AcpPromptError(`risposta mancante: ${expected}`));
          return true;
        }
        return false;
      });
      this.send({ ...body, id });
    });
  }

  private receive(line: string): void {
    for (const raw of line.split("\n")) {
      if (!raw.trim()) continue;
      let envelope: RpcEnvelope;
      try {
        envelope = JSON.parse(raw) as RpcEnvelope;
      } catch {
        continue;
      }
      if (!envelope.event || typeof envelope.event.type !== "string") continue;
      const id = envelope.id;
      const waiter = id ? this.waiters.get(id) : undefined;
      if (waiter) {
        if (waiter(envelope.event)) this.waiters.delete(id!);
      } else if (this.opened) {
        this.relay(envelope.event);
      }
    }
  }

  private send(body: Readonly<Record<string, unknown>>): void {
    if (this.closed) return;
    this.input.write(JSON.stringify(body) + "\n");
  }

  private nextId(): string {
    this.counter += 1;
    return `acp-${this.counter}`;
  }
}

export function modelInfo(state: unknown): AcpModelInfo | null {
  if (!state || typeof state !== "object") return null;
  const { model, models } = state as { model?: unknown; models?: unknown };
  if (typeof model !== "string" || !model) return null;
  const ids = Array.isArray(models) ? models.filter((id): id is string => typeof id === "string") : [];
  const all = ids.includes(model) ? ids : [model, ...ids];
  return { currentModelId: model, availableModels: all.map((modelId) => ({ modelId, name: modelId })) };
}
