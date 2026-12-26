import { mcpRoots, type McpRoot } from "./roots.js";
import { consumeEventStream } from "./event-stream.js";
import { McpWebSocket } from "./websocket.js";
import { McpTasks } from "./tasks.js";
import { MCP_CALL_IDLE_MS, ProgressRegistry, RenewableDeadline, progressDisplay, progressMaxMs, progressText, type ProgressTracker } from "./progress.js";
import { answerInputRequests } from "./input-requests.js";
import { McpSamplingError, answerSampling, samplingInteraction } from "./sampling.js";
import { answerElicitation } from "./elicitation.js";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface } from "node:readline";
import { MCP_PROTOCOL_VERSION, type McpCallToolResult, type McpToolDefinition } from "./protocol.js";
import { mcpOAuthConfig, type McpConnectionConfig } from "./config.js";
import { McpAuthRequired, McpOAuth } from "./oauth.js";
import { mcpHeadersHelper } from "./credentials-command.js";
import { sshAskpass, type AskpassBridge, type McpInteraction } from "./ssh-auth.js";
import { terminalInteraction } from "./terminal-prompt.js";
import { basename } from "node:path";
import { MCP_STARTUP_MS } from "./time-limits.js";
import { headerParams, requestHeaders, type HeaderParam } from "./request-headers.js";
import { HEADER_MISMATCH, McpReplyError, refusedResponse, replyError, UNSUPPORTED_VERSION } from "./reply-error.js";

const CLIENT_INFO = { name: "gobidgroup-talos", version: "0.1.14" };
const INPUT_ROUNDS = 8;
const LISTEN_MS = 24 * 60 * 60_000;
interface CallScope { readonly timeout?: number; readonly fixed?: boolean; readonly tracker?: ProgressTracker; readonly interaction?: McpInteraction }

export class McpClient {
  private readonly progress = new ProgressRegistry();
  private readonly deadlines = new Set<RenewableDeadline>();
  private readonly lifetime = new AbortController();
  private socket?: McpWebSocket;
  private legacyEndpoint?: string;
  private streaming = false;
  private stateless = false;
  private mirrored: ReadonlyMap<string, readonly HeaderParam[]> = new Map();
  private notificationCursor = "";
  private readonly notificationIds = new Set<string>();
  readonly tasks: McpTasks;
  readonly events: McpEvents;
  private child?: ChildProcessWithoutNullStreams;
  private id = 0;
  private version = "2025-06-18";
  private session?: string;
  private pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
  private askpass?: AskpassBridge;
  private helperHeaders?: Record<string, string>;
  private readonly oauth: McpOAuth;
  private capabilities: Record<string, unknown> = {};
  instructions = "";
  private readonly notifications = new Set<(method: string, params: Record<string, unknown>) => void>();
  private readonly interactions = new Set<McpInteraction>();
  onNotification(listener: (method: string, params: Record<string, unknown>) => void): () => void {
    this.notifications.add(listener);
    if (this.stateless) { this.listenForChanges(); }
    else if (this.config.type !== "sse" && this.config.type !== "ws" && !this.config.command && !this.streaming &&
      (["tools", "resources", "prompts"].some(key => recordOrEmpty(this.capabilities[key])["listChanged"]) || Object.hasOwn(recordOrEmpty(this.capabilities["experimental"]), "claude/channel"))) { this.streaming = true; void this.notificationStream(); }
    return () => { this.notifications.delete(listener); };
  }
  supports(capability: string): boolean { return !!this.capabilities[capability]; }
  private async serverMessage(message: Record<string, unknown>, signal = this.lifetime.signal): Promise<void> {
    const method = String(message["method"]), params = recordOrEmpty(message["params"]);
    if (message["id"] === undefined) {
      if (method === "notifications/progress") { this.progress.receive(params); return; }
      for (const listener of this.notifications) { try { listener(method, params); } catch {} }
      return;
    }
    const waitsForPerson = method === "elicitation/create" || method === "sampling/createMessage";
    const releases = waitsForPerson ? [...this.deadlines].map(deadline => deadline.hold()) : [];
    try { await this.send({ jsonrpc: "2.0", id: message["id"], ...await this.answer(method, params, signal) }, signal); }
    finally { for (const release of releases) release(); }
  }
  private async answer(method: string, params: Record<string, unknown>, signal: AbortSignal): Promise<Record<string, unknown>> {
    let response: Record<string, unknown>;
    if (method === "ping") response = { result: {} };
    else if (method === "roots/list") {
      try { response = { result: { roots: this.roots?.() ?? mcpRoots(this.cwd) } }; }
      catch { response = { error: { code: -32603, message: "Workspace roots unavailable" } }; }
    }
    else if (method === "elicitation/create") {
      try {
        const interaction = this.interaction ?? (this.interactions.size === 1 ? [...this.interactions][0] : undefined);
        response = { result: await answerElicitation(params, interaction, signal) };
      } catch { response = { result: { action: "cancel" } }; }
    } else if (method === "sampling/createMessage" && this.sampling) {
      try { response = { result: await answerSampling(params, samplingInteraction(this.interactions), signal) }; }
      catch (error) { response = { error: error instanceof McpSamplingError ? { code: error.code, message: error.message } : { code: -32603, message: "Sampling unavailable" } }; }
    } else response = { error: { code: -32601, message: "Method not supported" } };
    return response;
  }
  private clientCapabilities(): Record<string, unknown> {
    return { roots: { listChanged: !!this.roots }, elicitation: { form: {}, url: {} }, ...(this.sampling ? { sampling: {} } : {}) };
  }
  private requestMeta(tracker?: ProgressTracker): Record<string, unknown> {
    const fields = { ...(tracker ? { progressToken: tracker.token } : {}), ...(this.version === MCP_PROTOCOL_VERSION ? {
      "io.modelcontextprotocol/protocolVersion": this.version, "io.modelcontextprotocol/clientInfo": CLIENT_INFO,
      "io.modelcontextprotocol/clientCapabilities": { ...this.clientCapabilities(), extensions: { "io.modelcontextprotocol/tasks": {} } } } : {}) };
    return Object.keys(fields).length ? { _meta: fields } : {};
  }
  private async exchange(method: string, params: Record<string, unknown>, signal: AbortSignal, scope: CallScope = {}): Promise<Record<string, unknown>> {
    let extra: Record<string, unknown> = {};
    for (let round = 1; round <= INPUT_ROUNDS; round++) {
      const result = recordOrEmpty(await this.request(method, { ...params, ...extra }, signal, scope.timeout, scope.tracker, scope.fixed));
      if (result["resultType"] !== "input_required") return result;
      const bound = AbortSignal.any([this.lifetime.signal, signal]);
      const responses = await answerInputRequests(result["inputRequests"], { interaction: scope.interaction, roots: () => this.roots?.() ?? mcpRoots(this.cwd), signal: bound });
      bound.throwIfAborted();
      const asked = Object.keys(responses).length > 0;
      if (!asked && result["requestState"] === undefined) throw new Error("Risposta MCP non valida");
      if (!asked) await sleepUnlessAborted(250 * 2 ** round, bound);
      extra = { ...(asked ? { inputResponses: responses } : {}), ...(result["requestState"] !== undefined ? { requestState: result["requestState"] } : {}) };
    }
    throw new Error("Il server MCP chiede altri dati troppe volte");
  }
  async list(kind: "tools" | "resources" | "prompts" | "resourceTemplates" | "skills", signal?: AbortSignal): Promise<readonly Record<string, unknown>[]> {
    const method = kind === "resourceTemplates" ? "resources/templates/list" : `${kind}/list`;
    const capability = kind === "resourceTemplates" ? "resources" : kind;
    if (kind === "skills" ? !this.offersSkills() : !this.supports(capability)) return [];
    const items: Record<string, unknown>[] = []; const cursors = new Set<string>(); let cursor: string | undefined;
    for (let page = 0; page < 20; page++) {
      const result = recordOrEmpty(await this.request(method, cursor ? { cursor } : {}, signal, kind === "tools" ? this.startupMs : undefined));
      if (!Array.isArray(result[kind])) throw new Error("Catalogo MCP non valido");
      items.push(...(result[kind] as unknown[]).map(recordOrEmpty));
      if (items.length > 2000) throw new Error("Catalogo MCP troppo grande");
      cursor = typeof result["nextCursor"] === "string" ? result["nextCursor"] : undefined;
      if (!cursor) return kind === "tools" && this.stateless && this.config.url ? this.mirrorHeaders(items) : items;
      if (cursors.has(cursor)) throw new Error("Cursore MCP ripetuto"); cursors.add(cursor);
    }
    throw new Error("Troppe pagine nel catalogo MCP");
  }
  private mirrorHeaders(items: readonly Record<string, unknown>[]): readonly Record<string, unknown>[] {
    const read = items.map(tool => ({ tool, params: headerParams(recordOrEmpty(tool["inputSchema"])) }));
    this.mirrored = new Map(read.flatMap(({ tool, params }) => params?.length ? [[String(tool["name"]), params] as const] : []));
    for (const { tool, params } of read) if (!params) this.interaction?.notice?.(`${this.name}: strumento ${String(tool["name"]).slice(0, 100)} escluso, intestazioni x-mcp-header non valide`);
    return read.flatMap(({ tool, params }) => params ? [tool] : []);
  }
  private async callTool(params: Record<string, unknown>, signal: AbortSignal, scope: CallScope): Promise<Record<string, unknown>> {
    try { return await this.exchange("tools/call", params, signal, scope); }
    catch (error) {
      if (!this.stateless || !(error instanceof McpReplyError) || error.code !== HEADER_MISMATCH) throw error;
      await this.list("tools", signal);
      return this.exchange("tools/call", params, signal, scope);
    }
  }
  async readResource(uri: string, signal: AbortSignal): Promise<unknown> {
    if (!this.supports("resources")) throw new Error("Risorse MCP non supportate dal server");
    return this.exchange("resources/read", { uri }, signal);
  }
  offersSkills(): boolean { return offersSkills(this.capabilities); }
  async skill(uri: string, signal: AbortSignal): Promise<unknown> {
    if (!this.offersSkills()) throw new Error("Skill MCP non supportate dal server");
    return this.request("skills/get", { uri }, signal);
  }
  async getPrompt(name: string, args: Record<string, string>, signal: AbortSignal): Promise<unknown> {
    if (!this.supports("prompts")) throw new Error("Prompt MCP non supportati dal server");
    return this.exchange("prompts/get", { name, arguments: args }, signal);
  }
  constructor(private readonly config: McpConnectionConfig, private readonly env: NodeJS.ProcessEnv, private readonly cwd: string,
    private readonly name = config.url ?? "server", private readonly interaction?: McpInteraction, private readonly disconnected?: () => void, private readonly roots?: () => readonly McpRoot[],
    private readonly sampling = false) {
    this.oauth = new McpOAuth(name, mcpOAuthConfig(config, env), env);
    this.tasks = new McpTasks(name, (method, params, signal) => this.request(method, params, signal), this.lifetime.signal, cwd, env, JSON.stringify(config), () => this.roots?.() ?? mcpRoots(this.cwd));
    this.events = new McpEvents(name, (method, params, signal) => this.request(method, params, signal, 60_000), this.lifetime.signal);
  }
  private get startupMs(): number { return this.config.startupTimeout ?? MCP_STARTUP_MS; }
  needsConnection(): boolean { return this.offersEvents() || this.offersSkills() || Object.hasOwn(recordOrEmpty(this.capabilities["experimental"]), "claude/channel"); }
  offersEvents(): boolean { return mcpServerOffersEvents(this.capabilities); }
  async notifyRootsChanged(signal?: AbortSignal): Promise<void> {
    if (!this.roots || this.stateless) return;
    await this.send({ jsonrpc: "2.0", method: "notifications/roots/list_changed" }, AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(5000), ...(signal ? [signal] : [])]));
  }
  private expand(text: string): string {
    return text.replace(/\$\{(?:env:)?([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g, (_, key: string, fallback?: string) => {
      const value = this.env[key] ?? fallback;
      if (value === undefined) throw new Error(`Variabile d'ambiente richiesta: ${key}`);
      return value;
    });
  }
  private values(values: Readonly<Record<string, string>> = {}): Record<string, string> {
    return Object.fromEntries(Object.entries(values).map(([key, value]) => [key, this.expand(value)]));
  }
  private receiveText(text: string): void {
    const message = recordOrEmpty(JSON.parse(text));
    if (typeof message["method"] === "string") void this.serverMessage(message).catch(() => {});
    else if (typeof message["id"] === "number") {
      const request = this.pending.get(message["id"]);
      if (message["error"]) request?.reject(replyError(message["error"])); else request?.resolve(message["result"]);
    }
  }
  private async authHeaders(signal: AbortSignal): Promise<{ headers: Headers; explicitAuth: boolean; token: string | undefined }> {
    if (this.config.headersHelper && !this.helperHeaders) this.helperHeaders = await mcpHeadersHelper(this.config.headersHelper,
      { ...this.env, ...this.values(this.config.env), CLAUDE_CODE_MCP_SERVER_NAME: this.name, CLAUDE_CODE_MCP_SERVER_URL: this.expand(this.config.url!) }, this.config.cwd ?? this.cwd, signal);
    const headers = new Headers({ ...this.values(this.config.headers) });
    for (const [key, value] of Object.entries(this.helperHeaders ?? {})) headers.set(key, value);
    const explicitAuth = headers.has("Authorization"), token = explicitAuth ? undefined : await this.oauth.accessToken(signal);
    if (token) headers.set("Authorization", `Bearer ${token}`);
    return { headers, explicitAuth, token };
  }
  private listenForChanges(): void {
    if (this.streaming) return;
    const wanted = Object.fromEntries((["tools", "prompts", "resources"] as const).filter(key => recordOrEmpty(this.capabilities[key])["listChanged"] === true).map(key => [`${key}ListChanged`, true]));
    if (!Object.keys(wanted).length) return;
    this.streaming = true;
    void this.keepOpen(async () => { await this.request("subscriptions/listen", { notifications: wanted }, this.lifetime.signal, LISTEN_MS); });
  }
  private notificationStream(): Promise<void> {
    return this.keepOpen(async () => {
        const { headers } = await this.authHeaders(this.lifetime.signal); headers.set("Accept", "text/event-stream");
        headers.set("MCP-Protocol-Version", this.version); if (this.session) headers.set("Mcp-Session-Id", this.session);
        if (this.notificationCursor) headers.set("Last-Event-ID", this.notificationCursor);
        const headerAbort = new AbortController(), timer = setTimeout(() => headerAbort.abort(), 10000); timer.unref();
        let response: Response;
        try { response = await fetch(this.expand(this.config.url!), { method: "GET", headers, redirect: "error", signal: AbortSignal.any([this.lifetime.signal, headerAbort.signal]) }); }
        finally { clearTimeout(timer); }
        if ([404, 405, 501].includes(response.status)) { await response.body?.cancel(); return true; }
        await consumeEventStream(response, async event => {
          if (event.id !== undefined && event.id === "") { this.notificationCursor = ""; this.notificationIds.clear(); }
          if (event.id && this.notificationIds.has(event.id)) return;
          if (event.data) this.receiveText(event.data);
          if (event.id !== undefined) this.notificationCursor = event.id;
          if (event.id && event.data) { this.notificationIds.add(event.id); if (this.notificationIds.size > 512) this.notificationIds.delete(this.notificationIds.values().next().value!); }
        }, this.lifetime.signal);
        return false;
    });
  }
  private async keepOpen(open: () => Promise<boolean | void>): Promise<void> {
    let fastFailures = 0, reopens = 0;
    while (!this.lifetime.signal.aborted && reopens < 5) {
      const started = Date.now();
      try { if (await open()) return;
      } catch { if (this.lifetime.signal.aborted) return; }
      reopens++; if (Date.now() - started < 10000 && ++fastFailures >= 3) return;
      await new Promise<void>(resolve => {
        const finish = () => { clearTimeout(timer); this.lifetime.signal.removeEventListener("abort", finish); resolve(); };
        const timer = setTimeout(finish, Math.min(30000, 1000 * 2 ** (reopens - 1))); timer.unref();
        this.lifetime.signal.addEventListener("abort", finish, { once: true }); if (this.lifetime.signal.aborted) finish();
      });
    }
  }
  private async connectLegacy(signal?: AbortSignal): Promise<void> {
    const bound = AbortSignal.any([this.lifetime.signal, ...(signal ? [signal] : [])]);
    const { headers } = await this.authHeaders(bound); headers.set("Accept", "text/event-stream");
    const headerAbort = new AbortController(), headerTimer = setTimeout(() => headerAbort.abort(), this.startupMs);
    let response: Response;
    try { response = await fetch(this.expand(this.config.url!), { headers, redirect: "error", signal: AbortSignal.any([bound, headerAbort.signal]) }); }
    finally { clearTimeout(headerTimer); }
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Endpoint SSE MCP non ricevuto")), this.startupMs);
      void consumeEventStream(response, async event => {
        if (!event.data) return;
        if (event.type === "endpoint") {
          const endpoint = new URL(event.data, this.expand(this.config.url!));
          if (endpoint.origin !== new URL(this.expand(this.config.url!)).origin || endpoint.username || endpoint.password) throw new Error("Endpoint SSE fuori dall’origine autorizzata");
          this.legacyEndpoint = endpoint.href; clearTimeout(timer); resolve();
        } else this.receiveText(event.data);
      }, bound).then(() => { clearTimeout(timer); if (!bound.aborted) { reject(new Error("Stream SSE terminato")); this.disconnected?.(); } }, error => { clearTimeout(timer); reject(error); if (!bound.aborted) this.disconnected?.(); });
    });
  }
  private async discover(refusal: unknown, signal?: AbortSignal): Promise<Record<string, unknown>> {
    if (!(refusal instanceof McpReplyError) || this.config.type === "sse") throw refusal;
    this.version = MCP_PROTOCOL_VERSION; this.stateless = true; this.session = undefined;
    const found = await this.request("server/discover", {}, signal, this.startupMs).then(recordOrEmpty, (error: unknown) => {
      if (error instanceof McpAuthRequired) throw error;
      throw error instanceof McpReplyError && error.code === UNSUPPORTED_VERSION ? new Error("Versione MCP non supportata") : refusal;
    });
    const versions = found["supportedVersions"];
    if (!Array.isArray(versions) || !versions.includes(MCP_PROTOCOL_VERSION)) throw new Error("Versione MCP non supportata");
    return { ...found, protocolVersion: MCP_PROTOCOL_VERSION };
  }
  async connect(signal?: AbortSignal): Promise<readonly McpToolDefinition[]> {
    if (this.config.type === "ws") {
      const bound = AbortSignal.any([this.lifetime.signal, ...(signal ? [signal] : [])]), { headers } = await this.authHeaders(bound);
      this.socket = new McpWebSocket(text => this.receiveText(text), () => { if (!this.lifetime.signal.aborted) { this.fail(new Error("WebSocket MCP disconnesso")); this.disconnected?.(); } });
      await this.socket.connect(this.expand(this.config.url!), Object.fromEntries(headers.entries()), bound, this.startupMs);
    } else if (this.config.type === "sse") await this.connectLegacy(signal);
    if (this.config.command) {
      const command = this.expand(this.config.command), ssh = /^(?:ssh|ssh.exe)$/i.test(basename(command));
      const posix = process.platform !== "win32";
      const askpass = posix ? await sshAskpass(this.interaction ?? terminalInteraction, signal) : undefined;
      this.askpass = askpass;
      const { DISPLAY: display, ...bridge } = askpass?.env ?? {};
      this.child = spawn(command, [...(ssh && !askpass ? ["-oBatchMode=yes"] : []), ...(this.config.args?.map(arg => this.expand(arg)) ?? [])], {
        cwd: this.config.cwd ?? this.cwd, shell: false, windowsHide: true, stdio: "pipe",
        detached: posix,
        env: { ...this.env, ...bridge, ...(ssh && display ? { DISPLAY: display } : {}), CLAUDE_PROJECT_DIR: this.cwd, ...this.values(this.config.env) },
      }) as ChildProcessWithoutNullStreams;
      this.child.stderr.on("data", (chunk: Buffer) => {
        if (/confirm user presence|touch.*(?:key|security)|security key.*touch/i.test(chunk.toString().slice(0, 4096)))
          this.interaction?.notice?.("SSH: tocca la chiave di sicurezza per confermare l'accesso");
      });
      this.child.stdin.on("error", () => this.fail(new Error("Connessione MCP interrotta")));
      this.child.on("error", () => this.fail(new Error("Avvio del server MCP non riuscito")));
      this.child.on("exit", () => { this.fail(new Error("Connessione MCP terminata; per SSH verifica chiave, ssh-agent o autentica da /mcp")); this.askpass?.close(); this.disconnected?.(); });
      const lines = createInterface({ input: this.child.stdout });
      lines.on("line", line => {
        if (line.length > 8 * 1024 * 1024) { this.close(); return; }
        try {
          const message = recordOrEmpty(JSON.parse(line));
          if (typeof message["method"] === "string") {
            void this.serverMessage(message).catch(() => {});
          } else if (typeof message["id"] === "number") {
            const request = this.pending.get(message["id"]);
            if (message["error"]) request?.reject(replyError(message["error"]));
            else request?.resolve(message["result"]);
          }
        } catch { }
      });
    }
    const idle = new AbortController(), bridge = this.askpass;
    const ownLimit = this.config.startupTimeout !== undefined;
    const watchdog = bridge && (ownLimit || !this.interaction) ? setInterval(() => { if (!bridge.busy() && Date.now() - bridge.lastActivity() > this.startupMs) idle.abort(); }, Math.min(250, this.startupMs)) : undefined;
    watchdog?.unref();
    try {
      const initialized = await this.request("initialize", { protocolVersion: this.version,
        capabilities: this.clientCapabilities(), clientInfo: CLIENT_INFO },
        AbortSignal.any([idle.signal, ...(signal ? [signal] : [])]), bridge || this.interaction && !ownLimit ? Math.max(180_000, this.startupMs) : this.startupMs)
        .then(recordOrEmpty, (error: unknown) => this.discover(error, signal));
      clearInterval(watchdog);
      const version = initialized["protocolVersion"];
      if (!["2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25", "2026-07-28"].includes(String(version)))
        throw new Error("Versione MCP non supportata");
      this.version = String(version);
      if (!this.stateless) await this.send({ jsonrpc: "2.0", method: "notifications/initialized" },
        AbortSignal.any([AbortSignal.timeout(10_000), ...(signal ? [signal] : [])]));
      this.capabilities = recordOrEmpty(initialized["capabilities"]);
      this.instructions = typeof initialized["instructions"] === "string" ? initialized["instructions"].slice(0, 20_000) : "";
      return (await this.list("tools", signal)).flatMap(tool => typeof tool["name"] === "string" && /^[\w.-]{1,100}$/.test(tool["name"])
        ? [{ name: tool["name"], description: typeof tool["description"] === "string" ? tool["description"] : "", inputSchema: recordOrEmpty(tool["inputSchema"]) }] : []);
    } catch (error) { clearInterval(watchdog); this.close(); throw error; }
  }
  async call(name: string, args: Record<string, unknown>, signal: AbortSignal, interaction?: McpInteraction, sessionId?: string, onProgress?: (text: string) => void, idleMs = MCP_CALL_IDLE_MS): Promise<McpCallToolResult> {
    if (interaction) this.interactions.add(interaction);
    const tracker = this.progress.open(), display = onProgress && progressDisplay(onProgress);
    const unsubscribe = tracker.subscribe(progress => display?.update(progressText(progress)));
    let handedOver = false;
    try {
      const result = await this.callTool({ name, arguments: args }, signal, { timeout: this.config.timeout ?? idleMs, fixed: this.config.timeout !== undefined, tracker, interaction });
      if (result["resultType"] === "task") {
        const started = this.tasks.start(result, sessionId ?? "", !!sessionId && this.env["TALOS_MCP_TASK_BACKGROUND"] !== "0", interaction, { tracker, show: display?.update });
        handedOver = true;
        return await started as McpCallToolResult;
      }
      if (!Array.isArray(result["content"])) throw new Error("Risposta MCP non valida");
      return result as unknown as McpCallToolResult;
    } catch (error) {
      if (error instanceof McpSamplingError) return { content: [{ type: "text", text: "Il server MCP chiedeva di usare il modello: richiesta non consentita o non riuscita. La chiamata non è stata completata." }], isError: true };
      throw error;
    } finally {
      unsubscribe(); display?.close(); if (!handedOver) tracker.close();
      if (interaction) this.interactions.delete(interaction);
    }
  }
  private async request(method: string, input: unknown, signal?: AbortSignal, timeout = 10_000, tracker?: ProgressTracker, fixed = false): Promise<unknown> {
    const deadline = tracker && new RenewableDeadline(timeout, Math.max(timeout, progressMaxMs(this.env)));
    const id = ++this.id, bound = AbortSignal.any([deadline?.signal ?? AbortSignal.timeout(timeout), ...(signal ? [signal] : [])]);
    const params = method === "initialize" ? input : { ...recordOrEmpty(input), ...this.requestMeta(tracker) };
    const unsubscribe = deadline && !fixed && tracker?.subscribe(() => deadline.renew());
    tracker?.restart();
    if (deadline) this.deadlines.add(deadline);
    let abort: (() => void) | undefined;
    try {
      bound.throwIfAborted();
      if (!this.config.command && !this.socket && this.config.type !== "sse") return await this.send({ jsonrpc: "2.0", id, method, params }, bound);
      return await new Promise((resolve, reject) => {
        abort = () => {
          reject(new Error("Richiesta MCP interrotta o scaduta"));
          if (method === "tools/call") void this.send({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: id } }, AbortSignal.timeout(5000)).catch(() => {});
        };
        this.pending.set(id, { resolve, reject });
        bound.addEventListener("abort", abort, { once: true });
        this.send({ jsonrpc: "2.0", id, method, params }, bound).catch(reject);
      });
    } finally {
      this.pending.delete(id); if (abort) bound.removeEventListener("abort", abort);
      if (unsubscribe) unsubscribe(); if (deadline) { deadline.close(); this.deadlines.delete(deadline); }
    }
  }
  private metadataHeaders(message: Record<string, unknown>): Readonly<Record<string, string>> {
    const method = String(message["method"]), params = recordOrEmpty(message["params"]);
    return requestHeaders(method, params, method === "tools/call" ? this.mirrored.get(String(params["name"])) : undefined);
  }
  private async send(message: Record<string, unknown>, signal?: AbortSignal, retried = false): Promise<unknown> {
    signal = AbortSignal.any([this.lifetime.signal, ...(signal ? [signal] : [])]);
    signal.throwIfAborted();
    if (this.config.command) {
      if (!this.child || this.child.exitCode !== null || !this.child.stdin.writable) throw new Error("Server MCP non connesso");
      await new Promise<void>((resolve, reject) => this.child!.stdin.write(JSON.stringify(message) + "\n", error => error ? reject(error) : resolve()));
      return;
    }
    if (this.socket) { this.socket.send(JSON.stringify(message)); return; }
    const { headers, explicitAuth, token } = await this.authHeaders(signal);
    for (const [key, value] of Object.entries({ "Content-Type": "application/json", Accept: "application/json, text/event-stream",
        ...(this.session ? { "Mcp-Session-Id": this.session } : {}),
        ...(message["method"] !== "initialize" ? { "MCP-Protocol-Version": this.version } : {}),
        ...(this.stateless ? this.metadataHeaders(message) : {}) })) headers.set(key, value);
    const response = await fetch(this.legacyEndpoint ?? this.expand(this.config.url!), { method: "POST", redirect: "error", signal, headers,
      body: JSON.stringify(message) });
    if (response.status === 401 || response.status === 403) {
      const challenge = response.headers.get("www-authenticate") ?? ""; await response.body?.cancel();
      if (!retried && this.config.headersHelper) { this.helperHeaders = undefined; return this.send(message, signal, true); }
      if (!retried && token && response.status === 401 && await this.oauth.accessToken(signal, true)) return this.send(message, signal, true);
      if (!explicitAuth) throw new McpAuthRequired(challenge, response.status);
      throw new Error("Credenziali MCP rifiutate: verifica header o headersHelper in /mcp");
    }
    if (!response.ok) throw await refusedResponse(response);
    if (this.config.type === "sse") { await response.body?.cancel(); return; }
    const session = response.headers.get("mcp-session-id"); if (session) this.session = session;
    if (message["id"] === undefined || message["method"] === undefined) { await response.body?.cancel(); return; }
    if (response.headers.get("content-type")?.includes("text/event-stream")) {
      if (!response.body) throw new Error("Stream MCP vuoto");
      const reader = response.body.getReader(), decoder = new TextDecoder();
      let buffer = "", scanned = 0;
      try {
        while (true) {
          const chunk = await reader.read(); if (chunk.done) break;
          buffer += decoder.decode(chunk.value, { stream: true }).replace(/\r/g, "");
          if (buffer.length > 8 * 1024 * 1024) throw new Error("Risposta MCP troppo grande");
          let end: number;
          while ((end = buffer.indexOf("\n\n", scanned)) >= 0) {
            const event = buffer.slice(0, end); buffer = buffer.slice(end + 2); scanned = 0;
            const data = event.split("\n").filter(line => line.startsWith("data:")).map(line => line.slice(5).trimStart()).join("\n");
            if (!data) continue;
            const reply = recordOrEmpty(JSON.parse(data));
            if (typeof reply["method"] === "string") { await this.serverMessage(reply, signal); continue; }
            if (reply["id"] !== message["id"]) continue;
            if (reply["error"]) throw replyError(reply["error"]);
            return reply["result"];
          }
          scanned = Math.max(0, buffer.length - 1);
        }
      } finally { await reader.cancel(); }
      throw new Error("Stream MCP terminato senza risposta");
    }
    const reply = recordOrEmpty(JSON.parse(await boundedResponseText(response, 8 * 1024 * 1024)));
    if (reply["error"]) throw replyError(reply["error"], "Risposta MCP non valida o fallita");
    if (reply["id"] !== message["id"]) throw new Error("Risposta MCP non valida o fallita");
    return reply["result"];
  }
  private fail(error: Error): void { for (const request of this.pending.values()) request.reject(error); this.pending.clear(); }
  close(): void {
    this.lifetime.abort(); this.socket?.close(); this.notifications.clear(); this.interactions.clear();
    this.askpass?.close(); this.askpass = undefined;
    this.fail(new Error("Connessione MCP chiusa"));
    const child = this.child;
    const kill = (signal: NodeJS.Signals) => { try { if (process.platform !== "win32" && child?.pid) process.kill(-child.pid, signal); else child?.kill(signal); } catch { child?.kill(signal); } };
    child?.stdin.end(); if (child) kill("SIGTERM");
    if (child) setTimeout(() => { if (child.exitCode === null) kill("SIGKILL"); }, 1000).unref();
  }
}
import { sleepUnlessAborted } from "../core/abortable-sleep.js";
import { boundedResponseText } from "../core/bounded-response.js";
import { recordOrEmpty } from "../core/values.js";
import { McpEvents, mcpServerOffersEvents } from "./events.js";
import { offersSkills } from "./skill-catalog.js";
