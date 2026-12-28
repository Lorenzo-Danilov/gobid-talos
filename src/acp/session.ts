import { PassThrough } from "node:stream";
import { isAbsolute, resolve } from "node:path";
import { fileDiff, simulateEdit, snapshotFile, type AcpFileDiff } from "./file-diff.js";
import { inputAnswer, inputForm, selectAnswer, selectForm, type AcpElicitationForm, type AcpElicitationResult } from "./elicitation.js";
import type { AcpEditor, AcpEditorSession } from "./editor.js";
import type { EditorHost } from "../core/editor-host.js";
import type { TalosPermMode } from "../core/config.js";
import { sessionTitle, titleSource } from "../core/session-title.js";
import {
  ACP_CONFIG_IDS,
  clipToolOutput,
  commandEntries,
  configOptions,
  diffContent,
  replayUpdates,
  skillInvocation,
  toolKind,
  toolLocations,
  usageOf,
  userRequestOf,
  type AcpMcpConnection,
  type AcpPromptAttachment,
  type AcpModelState,
  type AcpSelectOption,
  type AcpProfile,
  isAcpProfile,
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
  readonly mcpServers?: Readonly<Record<string, AcpMcpConnection>>;
  readonly additionalDirectories?: readonly string[];
  readonly editor?: EditorHost;
  readonly automationFlow?: string;
}

export interface AcpOpenedTalos {
  readonly sessionId: string;
  readonly close: () => void;
}

export type AcpTalosOpener = (request: AcpOpenRequest, io: AcpRpcIo) => Promise<AcpOpenedTalos>;

export type AcpPermissionAnswer = "allow" | "allow_edits" | "reject" | "cancelled";

export interface AcpClientChannel {
  update(sessionId: string, update: Readonly<Record<string, unknown>>, replay?: boolean): void;
  requestPermission(sessionId: string, toolCall: Readonly<Record<string, unknown>>, options: ReturnType<typeof permissionOptions>): Promise<AcpPermissionAnswer>;
  elicit?(sessionId: string, form: AcpElicitationForm, toolCallId?: string): Promise<AcpElicitationResult>;
  canElicit?(): boolean;
  openEditor?(session: AcpEditorSession): AcpEditor | undefined;
}

export interface AcpModelInfo {
  readonly currentModelId: string;
  readonly availableModels: readonly { readonly modelId: string; readonly name: string }[];
}

export class AcpPromptError extends Error {}

export class AcpQuotaError extends AcpPromptError {
  constructor(message: string, readonly providerId?: string, readonly resetAt?: number) {
    super(message);
  }

  get data(): Readonly<Record<string, unknown>> {
    return {
      kind: "quota_exhausted",
      ...(this.providerId ? { providerId: this.providerId } : {}),
      ...(this.resetAt !== undefined ? { resetAt: new Date(this.resetAt).toISOString() } : {}),
    };
  }
}

function promptError(event: Readonly<Record<string, unknown>>): AcpPromptError {
  const message = String(event["message"] ?? "errore"), providerId = event["providerId"], resetAt = event["resetAt"];
  if (event["quota"] !== true) return new AcpPromptError(message);
  return new AcpQuotaError(message, typeof providerId === "string" ? providerId : undefined,
    typeof resetAt === "number" && !Number.isNaN(new Date(resetAt).getTime()) ? resetAt : undefined);
}

export class AcpAuthRequiredError extends Error {
  constructor() {
    super("autenticazione richiesta: nessun provider con credenziali, accedi con Talos");
  }
}

type RpcEnvelope = { readonly id: string | null; readonly event: Readonly<Record<string, unknown>> & { readonly type: string } };
type Waiter = (event: RpcEnvelope["event"]) => boolean;

const RPC_TIMEOUT_MS = 60_000;
export const ACP_TOOL_STREAM_FLUSH_MS = 100;
export const ACP_TOOL_STREAM_MAX = 256 * 1024;
export const ACP_TOOL_STREAM_TAIL = 8000;

export class AcpTalosSession {
  private readonly input = new PassThrough();
  private readonly waiters = new Map<string, Waiter>();
  private counter = 0;
  private opened: AcpOpenedTalos | null = null;
  private currentTool: string | null = null;
  private cancelled = false;
  private permMode: TalosPermMode = "normal";
  private profile: AcpProfile = "talos";
  private closed = false;
  private planShown = false;
  private modelState: AcpModelState | null = null;
  private readonly toolCalls = new Map<string, { readonly kind: string; readonly locations: readonly { readonly path: string }[]; readonly input: Readonly<Record<string, unknown>>; readonly file?: { readonly path: string; readonly before: string | null } }>();
  private cwd = process.cwd();
  private editor: AcpEditor | undefined;
  private readonly terminals = new Map<string, string>();
  private readonly outputs = new Map<string, { tail: string; pending: string; sent: number; timer: ReturnType<typeof setTimeout> | null }>();
  private skills: ReadonlySet<string> = new Set();
  private titled = false;
  private ready = false;
  private usage = emptyTurnUsage();
  private costUsd = 0;
  private compactions = 0;
  private compaction: string | null = null;
  private pendingAsks = 0;

  constructor(private readonly client: AcpClientChannel, private readonly suggestions = false) {}

  get id(): string {
    if (!this.opened) throw new Error("sessione ACP non aperta");
    return this.opened.sessionId;
  }

  get mode(): TalosPermMode {
    return this.permMode;
  }

  async open(opener: AcpTalosOpener, request: AcpOpenRequest): Promise<void> {
    this.cwd = request.cwd;
    this.editor = this.client.openEditor?.({ sessionId: () => this.id, showTerminal: (callId, terminalId) => this.showTerminal(callId, terminalId) });
    this.opened = await opener({ ...request, ...(this.editor ? { editor: this.editor } : {}) }, { input: this.input, write: (line) => this.receive(line) });
    const configured = await this.request({ type: "configure", permMode: "normal" }, "configured");
    if (isPermMode(configured["permMode"])) this.permMode = configured["permMode"];
    this.titled = Boolean(request.sessionId);
    this.ready = true;
  }

  async replay(): Promise<void> {
    const reply = await this.request({ type: "history" }, "history");
    const entries = Array.isArray(reply["entries"]) ? reply["entries"] as Record<string, unknown>[] : [];
    for (const update of replayUpdates(entries)) this.client.update(this.id, update, true);
  }

  async models(): Promise<AcpModelInfo | null> {
    try {
      const reply = await this.request({ type: "model" }, "model_state");
      this.modelState = modelStateOf(reply["state"]);
      return modelInfo(reply["state"]);
    } catch {
      return null;
    }
  }

  configOptions(): readonly AcpSelectOption[] {
    return configOptions(this.modelState, this.permMode, this.profile);
  }

  async setConfigOption(configId: unknown, value: unknown): Promise<readonly AcpSelectOption[]> {
    if (configId === ACP_CONFIG_IDS.mode) await this.setMode(value);
    else if (configId === ACP_CONFIG_IDS.model) await this.setModel(value);
    else if (configId === ACP_CONFIG_IDS.effort) await this.applyModel({ effort: typeof value === "string" ? value : String(value) });
    else if (configId === ACP_CONFIG_IDS.profile) await this.setProfile(value);
    else throw new AcpPromptError(`opzione sconosciuta: ${String(configId)}`);
    return this.configOptions();
  }

  async announceCommands(): Promise<void> {
    try {
      const reply = await this.request({ type: "commands" }, "commands");
      const commands = Array.isArray(reply["commands"]) ? reply["commands"] as { name: string; hint: string; description: string; source?: string }[] : [];
      this.skills = new Set(commands.filter((command) => command.source === "skill").map((command) => command.name));
      this.client.update(this.id, { sessionUpdate: "available_commands_update", availableCommands: commandEntries(commands) });
    } catch {
      return;
    }
  }

  async setProfile(value: unknown): Promise<void> {
    if (!isAcpProfile(value)) throw new AcpPromptError(`profilo sconosciuto: ${String(value)}`);
    const reply = await this.request({ type: "configure", profile: value }, "configured");
    this.profile = isAcpProfile(reply["profile"]) ? reply["profile"] : value;
  }

  async setMode(modeId: unknown): Promise<void> {
    if (!isPermMode(modeId)) throw new AcpPromptError(`modalita' sconosciuta: ${String(modeId)}`);
    const reply = await this.request({ type: "configure", permMode: modeId }, "configured");
    this.permMode = isPermMode(reply["permMode"]) ? reply["permMode"] : modeId;
  }

  async setModel(modelId: unknown): Promise<void> {
    if (typeof modelId !== "string" || !modelId.trim()) throw new AcpPromptError("modelId mancante");
    await this.applyModel({ model: modelId });
  }

  private async applyModel(change: { readonly model?: string; readonly effort?: string }): Promise<void> {
    const reply = await this.request({ type: "model", ...change }, "model_state");
    this.modelState = modelStateOf(reply["state"]) ?? this.modelState;
  }

  prompt(text: string, images: readonly { readonly data: string; readonly mime: string }[] = [], attachments: readonly AcpPromptAttachment[] = []): Promise<AcpStopReason> {
    if (!text.trim() && !images.length && !attachments.length) return Promise.reject(new AcpPromptError("prompt vuoto"));
    this.cancelled = false;
    this.usage = emptyTurnUsage();
    this.announceTitle(text);
    text = skillInvocation(text, this.skills);
    const id = this.nextId();
    let stopReason: AcpStopReason = "end_turn";
    return new Promise<AcpStopReason>((resolve, reject) => {
      this.waiters.set(id, (event) => {
        switch (event.type) {
          case "turn_end":
            stopReason = event["refusal"] ? "refusal" : stopReasonOf(event["stopReason"]);
            return false;
          case "done":
            this.settleTools(this.cancelled ? "cancelled" : "failed");
            resolve(this.cancelled ? "cancelled" : stopReason);
            return true;
          case "error":
            if (this.cancelled || event["code"] === "RPC_ABORTED") {
              this.settleTools("cancelled");
              resolve("cancelled");
            } else {
              this.settleTools("failed");
              reject(promptError(event));
            }
            return true;
          default:
            this.relay(event);
            return false;
        }
      });
      this.send({ id, type: "prompt", text, ...(images.length ? { images } : {}), ...(attachments.length ? { attachments } : {}) });
    });
  }

  turnUsage(): AcpTurnUsage | null {
    const { inputTokens, outputTokens, cachedReadTokens, cachedWriteTokens } = this.usage;
    if (!inputTokens && !outputTokens) return null;
    return {
      totalTokens: inputTokens + outputTokens + cachedReadTokens + cachedWriteTokens,
      inputTokens,
      outputTokens,
      ...(cachedReadTokens ? { cachedReadTokens } : {}),
      ...(cachedWriteTokens ? { cachedWriteTokens } : {}),
    };
  }

  cancel(): void {
    this.cancelled = true;
    this.send({ id: this.nextId(), type: "abort" });
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    for (const stream of this.outputs.values()) if (stream.timer) clearTimeout(stream.timer);
    this.outputs.clear();
    this.editor?.close();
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
        const start = toolCallStart({ id: call.id, name: call.name, input: call.input ?? {} });
        const edit = this.fileEdit({ name: call.name, input: call.input ?? {} });
        this.toolCalls.set(call.id, { kind: start.kind, locations: start.locations ?? [], input: start.rawInput, ...(edit.file ? { file: edit.file } : {}) });
        this.client.update(sessionId, { sessionUpdate: "tool_call", ...start, ...(edit.content.length ? { content: edit.content } : {}) });
        return;
      }
      case "tool_output":
        if (typeof event["callId"] === "string" && typeof event["chunk"] === "string") this.streamOutput(event["callId"], event["chunk"]);
        return;
      case "tool_result": {
        const result = event["result"] as { callId: string; output: string; isError: boolean } | undefined;
        if (!result?.callId) return;
        this.flushOutput(result.callId, true);
        if (this.currentTool === result.callId) this.currentTool = null;
        const tracked = this.toolCalls.get(result.callId);
        this.toolCalls.delete(result.callId);
        const output = { type: "content", content: { type: "text", text: clipToolOutput(String(result.output ?? "")) } };
        const terminalId = this.terminals.get(result.callId);
        this.terminals.delete(result.callId);
        const diff = !result.isError && tracked?.file ? this.appliedDiff(tracked.file) : null;
        this.client.update(sessionId, {
          sessionUpdate: "tool_call_update",
          toolCallId: result.callId,
          status: result.isError ? "failed" : "completed",
          content: terminalId ? [{ type: "terminal", terminalId }] : diff ? [diff, output] : [output],
        });
        return;
      }
      case "renamed":
        if (typeof event["name"] === "string" && event["name"].trim()) {
          this.titled = true;
          this.client.update(sessionId, { sessionUpdate: "session_info_update", title: event["name"].trim(), updatedAt: new Date().toISOString() });
        }
        return;
      case "prompt_suggestion":
        if (this.suggestions && typeof event["prompt"] === "string" && event["prompt"].trim()) {
          this.client.update(sessionId, { sessionUpdate: "prompt_suggestions_update", suggestions: [{ prompt: [{ type: "text", text: event["prompt"].trim() }] }] });
        }
        return;
      case "plan": {
        const groups = Array.isArray(event["groups"]) ? event["groups"] as { title: string; tasks: { title: string; status: string }[] }[] : [];
        const entries = planEntries(groups);
        if (!entries.length && !this.planShown) return;
        this.planShown = entries.length > 0;
        this.client.update(sessionId, { sessionUpdate: "plan", entries });
        return;
      }
      case "context_window": {
        const usage = usageOf(event["ledger"]);
        if (usage) this.client.update(sessionId, { sessionUpdate: "usage_update", ...usage, ...(this.costUsd > 0 ? { cost: { amount: Number(this.costUsd.toFixed(6)), currency: "USD" } } : {}) });
        return;
      }
      case "usage": {
        const usage = (event["record"] as { usage?: Record<string, unknown> } | undefined)?.usage;
        if (!usage) return;
        const count = (key: string): number => typeof usage[key] === "number" && Number.isFinite(usage[key]) ? usage[key] as number : 0;
        this.usage = {
          inputTokens: this.usage.inputTokens + count("inputTokens"),
          outputTokens: this.usage.outputTokens + count("outputTokens"),
          cachedReadTokens: this.usage.cachedReadTokens + count("cacheReadTokens"),
          cachedWriteTokens: this.usage.cachedWriteTokens + count("cacheWriteTokens"),
        };
        this.costUsd += count("costUsd");
        return;
      }
      case "compacting":
        this.compactions += 1;
        this.compaction = `${sessionId}-c${this.compactions}`;
        this.client.update(sessionId, { sessionUpdate: "compaction_update", compactionId: this.compaction, status: "in_progress" });
        return;
      case "compacted": {
        const compactionId = this.compaction ?? `${sessionId}-c${++this.compactions}`;
        this.compaction = null;
        const summary = typeof event["summary"] === "string" && event["summary"].trim() ? [{ type: "text", text: event["summary"] }] : undefined;
        this.client.update(sessionId, { sessionUpdate: "compaction_update", compactionId, status: "completed", ...(summary ? { summary } : {}) });
        return;
      }
      case "compaction_end":
        if (!this.compaction) return;
        this.client.update(sessionId, { sessionUpdate: "compaction_update", compactionId: this.compaction, status: this.cancelled ? "cancelled" : "completed" });
        this.compaction = null;
        return;
      case "perm_mode":
        if (isPermMode(event["mode"])) {
          this.permMode = event["mode"];
          if (!this.ready) return;
          this.client.update(sessionId, { sessionUpdate: "current_mode_update", currentModeId: event["mode"] });
          this.client.update(sessionId, { sessionUpdate: "config_option_update", configOptions: this.configOptions() });
        }
        return;
      case "model_state": {
        // `/model` and `/effort` changed them from the chat: the client's pickers follow.
        const state = modelStateOf(event["state"]);
        if (!state) return;
        this.modelState = state;
        if (this.ready) this.client.update(sessionId, { sessionUpdate: "config_option_update", configOptions: this.configOptions() });
        return;
      }
      case "permission_request":
        void this.askPermission(String(event["requestId"] ?? ""), String(event["action"] ?? ""), String(event["detail"] ?? ""));
        return;
      case "ui_request":
        void this.answerUi(event);
        return;
      case "ui_notify":
        if (event["level"] !== "info" && typeof event["message"] === "string" && event["message"].trim()) {
          this.client.update(sessionId, { sessionUpdate: "notice", severity: event["level"] === "error" ? "error" : "warning", title: event["message"].trim() });
        }
        return;
      default:
        return;
    }
  }

  private async askPermission(requestId: string, action: string, detail: string): Promise<void> {
    const toolCall = this.permissionCall(requestId, action, detail);
    const synthetic = toolCall["toolCallId"] === requestId;
    if (synthetic) this.client.update(this.id, { sessionUpdate: "tool_call", ...toolCall });
    const answer = await this.ask(toolCall, permissionOptions());
    const allow = answer === "allow" || answer === "allow_edits";
    if (synthetic) this.client.update(this.id, { sessionUpdate: "tool_call_update", toolCallId: requestId, status: allow ? "completed" : "failed" });
    this.send({ id: this.nextId(), type: "permission", requestId, allow, ...(answer === "allow_edits" ? { mode: "acceptEdits" } : {}) });
  }

  private async answerUi(event: RpcEnvelope["event"]): Promise<void> {
    const requestId = String(event["requestId"] ?? "");
    const title = String(event["title"] ?? "");
    if (event["kind"] === "confirm") {
      const options = permissionOptions().filter((option) => option.optionId !== "allow_edits");
      const answer = await this.ask(this.permissionCall(requestId, title, String(event["message"] ?? "")), options);
      this.send({ id: this.nextId(), type: "ui_response", requestId, value: answer === "allow" });
      return;
    }
    const items = Array.isArray(event["items"]) ? (event["items"] as unknown[]).map((item) => String(item)) : [];
    const form = event["kind"] === "select" ? selectForm(title, items)
      : event["kind"] === "input" ? inputForm(title, typeof event["placeholder"] === "string" ? event["placeholder"] : undefined)
        : null;
    const elicit = this.client.elicit?.bind(this.client);
    if (!form || !elicit || this.client.canElicit?.() === false) {
      this.send({ id: this.nextId(), type: "ui_response", requestId, value: null });
      return;
    }
    const result = await this.awaitUser(() => elicit(this.id, form, this.currentTool ?? undefined), null);
    const value = event["kind"] === "select" ? selectAnswer(result, items.length) : inputAnswer(result);
    this.send({ id: this.nextId(), type: "ui_response", requestId, value });
  }

  private ask(toolCall: Readonly<Record<string, unknown>>, options: ReturnType<typeof permissionOptions>): Promise<AcpPermissionAnswer> {
    return this.awaitUser(() => this.client.requestPermission(this.id, toolCall, options), "cancelled" as AcpPermissionAnswer);
  }

  private async awaitUser<T>(request: () => Promise<T>, fallback: T): Promise<T> {
    this.pendingAsks += 1;
    if (this.pendingAsks === 1) this.client.update(this.id, { sessionUpdate: "state_update", state: "requires_action" });
    try {
      return await request().catch(() => fallback);
    } finally {
      this.pendingAsks -= 1;
      if (this.pendingAsks === 0 && !this.cancelled && !this.closed) this.client.update(this.id, { sessionUpdate: "state_update", state: "running" });
    }
  }

  private fileEdit(call: { readonly name: string; readonly input: Readonly<Record<string, unknown>> }): { readonly content: readonly Readonly<Record<string, unknown>>[]; readonly file?: { readonly path: string; readonly before: string | null } } {
    const fallback = diffContent(call);
    const raw = call.input["path"];
    if ((call.name !== "edit_file" && call.name !== "write_file") || typeof raw !== "string" || !raw.trim() || raw.startsWith("~")) return { content: fallback };
    const path = isAbsolute(raw) ? raw : resolve(this.cwd, raw);
    const before = snapshotFile(path);
    if (before === undefined) return { content: fallback };
    const after = simulateEdit(call.name, call.input, before);
    const diff = after === undefined ? null : fileDiff(path, before, after);
    return { content: diff ? [diff] : fallback, file: { path, before } };
  }

  private appliedDiff(file: { readonly path: string; readonly before: string | null }): AcpFileDiff | null {
    const edited = this.editor?.takeEdit(file.path);
    if (edited) return fileDiff(file.path, edited.before ?? file.before, edited.after);
    const after = snapshotFile(file.path);
    return typeof after === "string" ? fileDiff(file.path, file.before, after) : null;
  }

  private showTerminal(callId: string, terminalId: string): void {
    if (this.closed || !this.toolCalls.has(callId)) return;
    this.terminals.set(callId, terminalId);
    this.client.update(this.id, { sessionUpdate: "tool_call_update", toolCallId: callId, status: "in_progress", content: [{ type: "terminal", terminalId }] });
  }

  private streamOutput(callId: string, chunk: string): void {
    if (!chunk || !this.toolCalls.has(callId) || this.terminals.has(callId)) return;
    const stream = this.outputs.get(callId) ?? { tail: "", pending: "", sent: 0, timer: null };
    this.outputs.set(callId, stream);
    if (stream.sent + stream.pending.length >= ACP_TOOL_STREAM_MAX) return;
    stream.pending += chunk.slice(0, ACP_TOOL_STREAM_MAX - stream.sent - stream.pending.length);
    if (!stream.timer) {
      stream.timer = setTimeout(() => this.flushOutput(callId, false), ACP_TOOL_STREAM_FLUSH_MS);
      stream.timer.unref?.();
    }
  }

  private flushOutput(callId: string, done: boolean): void {
    const stream = this.outputs.get(callId);
    if (!stream) return;
    if (stream.timer) clearTimeout(stream.timer);
    stream.timer = null;
    if (stream.pending && !this.closed) {
      stream.tail = (stream.tail + stream.pending).slice(-ACP_TOOL_STREAM_TAIL);
      stream.sent += stream.pending.length;
      this.client.update(this.id, {
        sessionUpdate: "tool_call_content_chunk",
        toolCallId: callId,
        content: { type: "content", content: { type: "text", text: stream.pending } },
        _tail: stream.tail,
      });
      stream.pending = "";
    }
    if (done) this.outputs.delete(callId);
  }

  private settleTools(status: "cancelled" | "failed"): void {
    for (const callId of [...this.outputs.keys()]) this.flushOutput(callId, true);
    for (const toolCallId of this.toolCalls.keys()) this.client.update(this.id, { sessionUpdate: "tool_call_update", toolCallId, status });
    this.toolCalls.clear();
    this.terminals.clear();
    this.currentTool = null;
  }

  private permissionCall(requestId: string, action: string, detail: string): Readonly<Record<string, unknown>> {
    const tool = this.currentTool ? this.toolCalls.get(this.currentTool) : undefined;
    if (this.currentTool && tool) {
      return {
        toolCallId: this.currentTool,
        title: permissionTitle(action, detail),
        kind: tool.kind,
        ...(tool.locations.length ? { locations: tool.locations } : {}),
        rawInput: tool.input,
      };
    }
    const kind = action === "bash" ? "execute" : toolKind(action);
    const locations = toolLocations({ path: detail.trim() });
    return {
      toolCallId: requestId,
      title: permissionTitle(action, detail),
      kind,
      status: "pending",
      ...(kind === "edit" || kind === "delete" || kind === "move" || kind === "read" ? { locations } : {}),
      rawInput: kind === "execute" ? { command: detail } : { action, detail },
    };
  }

  private announceTitle(text: string): void {
    if (this.titled) return;
    const title = sessionTitle(titleSource(userRequestOf(text)));
    if (!title) return;
    this.titled = true;
    this.client.update(this.id, { sessionUpdate: "session_info_update", title });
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

export interface AcpTurnUsage {
  readonly totalTokens: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cachedReadTokens?: number;
  readonly cachedWriteTokens?: number;
}

function emptyTurnUsage(): { inputTokens: number; outputTokens: number; cachedReadTokens: number; cachedWriteTokens: number } {
  return { inputTokens: 0, outputTokens: 0, cachedReadTokens: 0, cachedWriteTokens: 0 };
}

export function modelStateOf(state: unknown): AcpModelState | null {
  if (!state || typeof state !== "object") return null;
  const { model, effort, efforts, models } = state as Record<string, unknown>;
  if (typeof model !== "string" || !model) return null;
  const strings = (value: unknown): string[] => Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
  return { model, effort: typeof effort === "string" ? effort : "", efforts: strings(efforts), models: strings(models) };
}

export function modelInfo(state: unknown): AcpModelInfo | null {
  if (!state || typeof state !== "object") return null;
  const { model, models } = state as { model?: unknown; models?: unknown };
  if (typeof model !== "string" || !model) return null;
  const ids = Array.isArray(models) ? models.filter((id): id is string => typeof id === "string") : [];
  const all = ids.includes(model) ? ids : [model, ...ids];
  return { currentModelId: model, availableModels: all.map((modelId) => ({ modelId, name: modelId })) };
}
