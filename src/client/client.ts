import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { readFile } from "node:fs/promises";
import { basename, extname } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

export type TalosEvent = Readonly<Record<string, unknown>> & { readonly type: string };
export type StepState = "running" | "waiting" | "completed" | "failed";
export type RunEnding = "completed" | "failed" | "stopped" | "waiting";
export interface Usage { readonly requests: number; readonly inputTokens: number; readonly outputTokens: number; readonly cacheReadTokens: number; readonly costUsd: number }
export interface Answer<Value = unknown> { readonly text: string; readonly usage?: Usage; readonly value?: Value }
export interface Question { readonly text: string; readonly options: readonly string[] }
export type Image = { readonly path: string } | { readonly data: string; readonly mime: string; readonly filename?: string };
export interface ChatSummary { readonly id: string; readonly name?: string | null; readonly archived?: boolean }
export interface RewindPoint { readonly id: string; readonly at: number; readonly prompt: string; readonly files: readonly string[] }
export type RewindScope = "both" | "files" | "chat";
export interface StepTarget { readonly integration: string; readonly run: string; readonly node: string }
export interface IntegrationNode { readonly id: string; readonly name?: string; readonly kind?: "start" | "step" | "talos" | "human" | "end" }
export interface IntegrationEdge { readonly from: string; readonly to: string; readonly label?: string; readonly conditional?: boolean }
export interface IntegrationMap {
  readonly schema: 1; readonly id: string; readonly name: string; readonly kind?: "flow" | "app" | "service";
  readonly framework?: string; readonly description?: string; readonly url?: string;
  readonly nodes: readonly IntegrationNode[]; readonly edges: readonly IntegrationEdge[];
}
export type PermissionAnswer = boolean | { readonly allow: boolean; readonly reason?: string };
export type Effort = "low" | "medium" | "high" | "xhigh" | "max" | (string & {});
export interface ModelState { readonly model: string; readonly effort: string; readonly efforts: readonly string[]; readonly models: readonly string[] }
export type ToolAnswer = string | null | undefined | void | { readonly input: Readonly<Record<string, unknown>> };
export interface ProgramTool { readonly name: string; readonly description: string; readonly inputSchema: Readonly<Record<string, unknown>>; readonly run: (input: never) => unknown }
export interface CommandSummary { readonly name: string; readonly description?: string }
export interface TalosOptions {
  readonly cwd?: string;
  readonly automationFlow?: string;
  readonly model?: string;
  readonly command?: readonly string[];
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly effort?: Effort;
  readonly tools?: readonly string[];
  readonly excludeTools?: readonly string[];
  readonly addDirs?: readonly string[];
  readonly agent?: string;
  readonly fallbackModel?: string;
  readonly onEvent?: (event: TalosEvent) => void;
  readonly onPermission?: (action: string, detail: string) => PermissionAnswer | Promise<PermissionAnswer>;
  readonly onTool?: (name: string, input: Readonly<Record<string, unknown>>) => ToolAnswer | Promise<ToolAnswer>;
  readonly programTools?: readonly ProgramTool[];
  readonly agents?: boolean;
  readonly onQuestion?: (question: Question) => string | null | undefined | Promise<string | null | undefined>;
  readonly resume?: string;
  readonly continueLast?: boolean;
  readonly fork?: boolean;
  readonly maxCostUsd?: number;
  readonly maxTurns?: number;
  readonly instructions?: string;
  readonly skills?: readonly string[];
  readonly plugins?: readonly string[];
  readonly timeoutMs?: number;
  readonly startTimeoutMs?: number;
}
export interface AskOptions { readonly schema?: Readonly<Record<string, unknown>>; readonly images?: readonly Image[]; readonly step?: StepTarget; readonly onEvent?: (event: TalosEvent) => void; readonly signal?: AbortSignal }

export class TalosError extends Error {
  constructor(message: string, readonly code?: string) { super(message); this.name = "TalosError"; }
}

interface Waiting { accept(event: TalosEvent): void; fail(error: Error): void }
interface RequestOptions { readonly timeoutMs?: number; readonly signal?: AbortSignal; readonly onEvent?: (event: TalosEvent) => void }

const PRIVATE = { TALOS_BACKEND_ADMIN_TOKEN: undefined, TALOS_BACKEND_MANAGE_TOKEN: undefined, TALOS_DASHBOARD_SOURCES: undefined };
const PROTOCOL = "gobidgroup.talos-rpc", NEEDED = ["prompt", "integration", "tool_guard"], KEPT_ERROR = 2000, CLOSE_MS = 10_000;

const IMAGE_TYPES: Readonly<Record<string, string>> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp" };
const MAX_IMAGES = 10;

function startArguments(options: TalosOptions): readonly string[] {
  if (options.resume !== undefined && options.continueLast) throw new TalosError("scegli tra resume e continueLast");
  if (options.fork && options.resume === undefined && !options.continueLast) throw new TalosError("fork copia una chat: aggiungi resume o continueLast");
  return ["--rpc",
    ...(options.cwd ? ["--cwd", options.cwd] : []),
    ...(options.model ? ["--model", options.model] : []),
    ...(options.effort ? ["--effort", options.effort] : []),
    ...(options.tools ? ["--tools", options.tools.join(",")] : []),
    ...(options.excludeTools?.length ? ["--exclude-tools", options.excludeTools.join(",")] : []),
    ...(options.addDirs ?? []).flatMap(path => ["--add-dir", path]),
    ...(options.agent ? ["--agent", options.agent] : []),
    ...(options.fallbackModel ? ["--fallback-model", options.fallbackModel] : []),
    ...(options.resume !== undefined ? ["--session-id", options.resume] : []),
    ...(options.continueLast ? ["--continue"] : []),
    ...(options.fork ? ["--fork"] : []),
    ...(options.maxCostUsd !== undefined ? ["--max-cost", String(options.maxCostUsd)] : []),
    ...(options.maxTurns !== undefined ? ["--max-turns", String(options.maxTurns)] : []),
    ...(options.instructions ? ["--append-system-prompt", options.instructions] : []),
    ...(options.skills ?? []).flatMap(path => ["--skill", path]),
    ...(options.plugins ?? []).flatMap(path => ["--plugin-dir", path])];
}

async function loadImage(image: Image): Promise<Readonly<Record<string, string>>> {
  if (!("path" in image)) {
    if (!Object.values(IMAGE_TYPES).includes(image.mime)) throw new TalosError(`tipo di immagine non supportato: ${image.mime}`);
    return { ...image };
  }
  const mime = IMAGE_TYPES[extname(image.path).toLowerCase()];
  if (!mime) throw new TalosError(`tipo di immagine non supportato: ${image.path}`);
  return { data: (await readFile(image.path)).toString("base64"), mime, filename: basename(image.path) };
}

export function installedTalos(): readonly string[] {
  const own = import.meta.url;
  return [process.execPath, fileURLToPath(new URL("../index" + own.slice(own.lastIndexOf(".")), own))];
}

export class Talos {
  private readonly process: ChildProcessWithoutNullStreams;
  private readonly waiting = new Map<string, Waiting>();
  private readonly ready: Promise<void>;
  private readonly exited: Promise<void>;
  private failure = "";
  private broken = false;
  private closed = false;
  private counter = 0;

  constructor(private readonly options: TalosOptions = {}) {
    const [program, ...given] = options.command ?? installedTalos();
    if (!program) throw new TalosError("command non puo' essere vuoto");
    this.process = spawn(program, [...given, ...startArguments(options)], {
      env: { ...process.env, ...options.env, ...PRIVATE, ...(options.automationFlow ? { TALOS_AUTOMATION_FLOW: options.automationFlow } : {}), ...(options.agents ? { TALOS_RPC_AGENTS: "1", TALOS_BACKGROUND_AGENTS: "0" } : {}) }, windowsHide: true,
    });
    this.process.stdin.on("error", () => {});
    this.process.stderr.setEncoding("utf8").on("data", (text: string) => { this.failure = (this.failure + text).slice(-KEPT_ERROR); });
    this.exited = new Promise(resolve => {
      const end = (): void => { this.end(); resolve(); };
      this.process.once("close", end);
      this.process.once("error", error => { this.failure ||= error.message; end(); });
    });
    createInterface({ input: this.process.stdout }).on("line", line => this.read(line));
    this.ready = this.prepare();
    this.ready.catch(() => {});
  }

  async ask<Value = unknown>(text: string, { step, onEvent, signal, schema, images = [] }: AskOptions = {}): Promise<Answer<Value>> {
    let answer = "", usage: Usage | undefined, structured: { readonly value: Value } | undefined;
    if (images.length > MAX_IMAGES) throw new TalosError(`al massimo ${MAX_IMAGES} immagini per richiesta`);
    const loaded = await Promise.all(images.map(loadImage));
    await this.ready;
    await this.request("prompt", { text, literal: true, ...(step ? { step } : {}), ...(schema ? { schema } : {}), ...(loaded.length ? { images: loaded } : {}) }, { signal, onEvent: event => {
      if (event.type === "text") answer += String(event["delta"] ?? "");
      else if (event.type === "tool_result" || event.type === "structured_retry") answer = "";
      else if (event.type === "structured_output") structured = { value: event["value"] as Value };
      else if (event.type === "usage_report") usage = event["session"] as Usage;
      onEvent?.(event);
    } });
    if (schema && !structured) throw new TalosError("Questa versione di Talos non sa rispondere con uno schema: aggiorna con talos update", "PROTOCOL");
    return { text: answer.trim(), ...(usage ? { usage } : {}), ...structured };
  }

  async send(text: string): Promise<void> {
    await this.ready;
    await this.request("send", { text });
  }

  async interrupt(): Promise<void> {
    await this.ready;
    await this.request("abort", {});
  }

  async chatId(): Promise<string> {
    return String((await this.result("history", {}, "history"))["sessionId"]);
  }

  async archive(chat?: string, archived = true): Promise<void> {
    await this.result("archive", { ...(chat === undefined ? {} : { sessionId: chat }), archived }, "archived");
  }

  async chats({ archived = false }: { readonly archived?: boolean } = {}): Promise<readonly ChatSummary[]> {
    return (await this.result("sessions", { archived }, "sessions"))["sessions"] as readonly ChatSummary[];
  }

  async history(): Promise<TalosEvent> {
    return await this.result("history", {}, "history");
  }

  async rename(name: string): Promise<void> {
    await this.result("rename", { name }, "renamed");
  }

  async commands(): Promise<readonly CommandSummary[]> {
    return (await this.result("commands", {}, "commands"))["commands"] as readonly CommandSummary[];
  }

  async model(change: { readonly model?: string; readonly effort?: Effort } = {}): Promise<ModelState> {
    return (await this.result("model", change, "model_state"))["state"] as ModelState;
  }

  async rewindPoints(): Promise<readonly RewindPoint[]> {
    return (await this.result("rewind", {}, "rewind_points"))["points"] as readonly RewindPoint[];
  }

  async rewind(point: string, restore: RewindScope = "both"): Promise<readonly string[]> {
    return (await this.result("rewind", { point, restore }, "rewound"))["files"] as readonly string[];
  }

  async register(map: IntegrationMap): Promise<void> {
    await this.integration("integration", { action: "register", map });
  }

  async startRun(integration: string): Promise<string> {
    return (await this.integration("run", { action: "run_start", integration })).id;
  }

  async endRun(integration: string, run: string, state: RunEnding): Promise<void> {
    await this.integration("run", { action: "run_end", integration, run, state });
  }

  async reportStep(target: StepTarget, state: StepState, extra: { readonly step?: string; readonly error?: string } = {}): Promise<string> {
    return (await this.integration("step", { action: "step", ...target, state, ...extra })).id;
  }

  async close(): Promise<void> {
    this.process.stdin.end();
    const timer = setTimeout(() => this.process.kill("SIGKILL"), CLOSE_MS);
    await this.exited;
    clearTimeout(timer);
  }

  private async prepare(): Promise<void> {
    const events = await this.request("capabilities", {}, { timeoutMs: this.options.startTimeoutMs ?? 60_000 });
    const protocol = events.find(event => event.type === "capabilities")?.["protocol"] as { readonly name?: string; readonly requests?: readonly string[] } | undefined;
    if (protocol?.name !== PROTOCOL || !NEEDED.every(name => protocol.requests?.includes(name))) throw new TalosError("Questa versione di Talos non parla con l'SDK: aggiorna con talos update", "PROTOCOL");
    if (this.options.onPermission) await this.request("configure", { permissions: "interactive" });
    if (this.options.onTool) await this.request("tool_guard", { enabled: true });
    if (this.options.programTools?.length) await this.request("program_tools", { tools: this.options.programTools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) });
  }

  private async integration(result: "integration" | "run" | "step", fields: Readonly<Record<string, unknown>>): Promise<{ readonly id: string }> {
    const found = (await this.result("integration", fields, "integration"))[result];
    if (!found) throw new TalosError("Risposta di Talos incompleta", "PROTOCOL");
    return found as { readonly id: string };
  }

  private async result(request: string, fields: Readonly<Record<string, unknown>>, type: string): Promise<TalosEvent> {
    await this.ready;
    const found = (await this.request(request, fields)).find(event => event.type === type);
    if (!found) throw new TalosError("Risposta di Talos incompleta", "PROTOCOL");
    return found;
  }

  private request(type: string, fields: Readonly<Record<string, unknown>>, { timeoutMs = this.options.timeoutMs ?? 900_000, signal, onEvent }: RequestOptions = {}): Promise<readonly TalosEvent[]> {
    if (this.closed) return Promise.reject(this.closedError());
    if (signal?.aborted) return Promise.reject(signal.reason);
    this.counter += 1;
    const id = `js-${this.counter}`, received: TalosEvent[] = [];
    return new Promise((resolve, reject) => {
      const settle = (finish: () => void): void => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", aborted);
        this.waiting.delete(id);
        finish();
      };
      const stop = (error: unknown): void => settle(() => { this.write({ id: `${id}-abort`, type: "abort", target: id }); reject(error); });
      const aborted = (): void => stop(signal!.reason);
      const timer = setTimeout(() => stop(new TalosError("Talos non ha finito in tempo", "TIMEOUT")), timeoutMs);
      signal?.addEventListener("abort", aborted, { once: true });
      this.waiting.set(id, {
        fail: error => settle(() => reject(error)),
        accept: event => {
          const answering = this.answering(event);
          if (answering) { void answering.catch(stop); return; }
          try { onEvent?.(event); } catch (error) { stop(error); return; }
          if (!onEvent) received.push(event);
          if (event.type === "error") settle(() => reject(new TalosError(String(event["message"] ?? "errore di Talos"), typeof event["code"] === "string" ? event["code"] : undefined)));
          else if (event.type === "done" || type === "abort" && event.type === "aborted") settle(() => resolve(received));
        },
      });
      this.write({ id, type, ...fields });
    });
  }

  private answering(event: TalosEvent): Promise<void> | undefined {
    if (event.type === "permission_request") return this.decidePermission(event);
    if (event.type === "tool_guard_request") return this.decideTool(event);
    if (event.type === "program_tool_request") return this.runProgramTool(event);
    return event.type === "ui_request" ? this.answerQuestion(event) : undefined;
  }

  private async runProgramTool(event: TalosEvent): Promise<void> {
    const tool = this.options.programTools?.find(item => item.name === event["name"]);
    let output: string, isError = false;
    try {
      const value = await tool?.run(event["input"] as never);
      output = typeof value === "string" ? value : JSON.stringify(value) ?? "";
    } catch (error) { output = `${String(event["name"])} non e' riuscito: ${error instanceof Error ? error.message : String(error)}`; isError = true; }
    this.counter += 1;
    this.write({ id: `program-${this.counter}`, type: "program_tool_answer", requestId: event["requestId"], output, ...(isError ? { isError } : {}) });
  }

  private async decidePermission(event: TalosEvent): Promise<void> {
    let allow = false, note: string | undefined;
    try {
      const answer = await this.options.onPermission?.(String(event["action"]), String(event["detail"]));
      allow = typeof answer === "object" && answer !== null ? answer.allow === true : answer === true;
      if (!allow && typeof answer === "object" && answer?.reason) note = answer.reason;
    }
    finally { this.counter += 1; this.write({ id: `permission-${this.counter}`, type: "permission", requestId: event["requestId"], allow, ...(note ? { note } : {}) }); }
  }

  private async answerQuestion(event: TalosEvent): Promise<void> {
    let value: string | number | null = null;
    try {
      if (event["kind"] === "select" || event["kind"] === "input") {
        const options = event["kind"] === "select" ? event["items"] as readonly string[] : [];
        const answer = await this.options.onQuestion?.({ text: String(event["title"]), options }) ?? null;
        if (answer !== null && options.length && !options.includes(answer)) throw new TalosError(`risposta fuori dalle scelte: ${answer}`);
        value = answer !== null && options.length ? options.indexOf(answer) : answer;
      }
    } finally { this.counter += 1; this.write({ id: `ui-${this.counter}`, type: "ui_response", requestId: event["requestId"], value }); }
  }

  private async decideTool(event: TalosEvent): Promise<void> {
    let answer: ToolAnswer = "Il controllo dell'applicazione non e' riuscito";
    try { answer = await this.options.onTool?.(String(event["toolName"]), event["input"] as Readonly<Record<string, unknown>>); }
    finally {
      this.counter += 1;
      const decision = typeof answer === "string" ? { allow: false, reason: answer } : { allow: true, ...(answer ? { input: answer.input } : {}) };
      this.write({ id: `guard-${this.counter}`, type: "tool_guard_answer", requestId: event["requestId"], ...decision });
    }
  }

  private write(message: Readonly<Record<string, unknown>>): void {
    if (!this.closed && this.process.stdin.writable) this.process.stdin.write(JSON.stringify(message) + "\n");
  }

  private read(line: string): void {
    let message: { readonly id?: unknown; readonly event?: TalosEvent };
    try { message = JSON.parse(line) as typeof message; } catch {
      if (!line.trimStart().startsWith("{")) return;
      this.broken = true;
      this.process.kill("SIGKILL");
      return;
    }
    if (!message?.event) return;
    const waiting = typeof message.id === "string" ? this.waiting.get(message.id) : undefined;
    if (waiting) waiting.accept(message.event);
    else this.outside(message.event, message.id === null || message.id === undefined);
  }

  private outside(event: TalosEvent, unowned: boolean): void {
    const answer = this.answering(event);
    if (answer) { answer.catch(() => {}); return; }
    if (unowned) try { this.options.onEvent?.(event); } catch { }
  }

  private end(): void {
    this.closed = true;
    for (const waiting of [...this.waiting.values()]) waiting.fail(this.closedError());
  }

  private closedError(): TalosError {
    if (this.broken) return new TalosError("Talos ha mandato una risposta illeggibile", "PROTOCOL");
    const detail = this.failure.trim();
    return new TalosError(detail ? `Talos si e' chiuso: ${detail}` : "Talos si e' chiuso", "CLOSED");
  }
}

export async function ask<Value = unknown>(text: string, options: TalosOptions & AskOptions = {}): Promise<Answer<Value>> {
  const { step, onEvent, signal, schema, images, ...talosOptions } = options, talos = new Talos(talosOptions);
  try { return await talos.ask<Value>(text, { step, onEvent, signal, schema, images }); }
  finally { await talos.close(); }
}
