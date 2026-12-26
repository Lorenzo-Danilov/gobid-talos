import { authorizeConnector } from "../core/connector-policy.js";
import { managedPolicyPath, permittedMcpServers } from "../core/managed-policy.js";
import { mcpRootPaths, mcpRoots } from "./roots.js";
import { McpTasks } from "./tasks.js";
import { backgroundAfterMs, backgroundNotice, callOrContinue, MCP_BACKGROUND_IDLE_MS } from "./background-call.js";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { readConfigObject, updateConfigObject } from "../core/config-storage.js";
import { talosConfigDir } from "../core/env-paths.js";
import { runtimeEvents } from "../core/runtime-events.js";
import type { McpToolDefinition } from "./protocol.js";

import type { ToolRegistry } from "../tools/registry.js";
import { configuredMcpServers, normalizeMcpConfig, mcpOAuthConfig, type McpConnectionConfig } from "./config.js";
import { McpClient } from "./client.js";
import { McpAuthRequired } from "./oauth.js";
import { MCP_STARTUP_MS, startupExpired } from "./time-limits.js";
import type { McpInteraction } from "./ssh-auth.js";
import { normalizePromptCatalog, type McpPromptCommand } from "./prompt-commands.js";
import { recordOrEmpty } from "../core/values.js";
import { offerMcpSignIn } from "./sign-in-offer.js";
import { runSampling, samplingEnabled, type SamplingModel } from "./sampling.js";
import type { ToolContext } from "../core/types.js";
import type { McpServerInstructions } from "./server-instructions.js";
import { readSavedCatalog, saveCatalog, startsOnFirstUse } from "./tool-cache.js";
import { McpSkillReader, parseSkillCatalog, skillCommands, type McpSkillEntry, type McpSkillText } from "./skill-catalog.js";

const NATIVE_NAME = /^[\w-]{1,64}$/;

export class McpRuntime {
  private rootPaths: readonly string[];
  private rootRevision = 0;
  async setRoots(paths: readonly string[], signal?: AbortSignal): Promise<readonly string[]> {
    const next = mcpRootPaths(this.cwd, paths);
    signal?.throwIfAborted();
    if (JSON.stringify(next) === JSON.stringify(this.rootPaths)) return [];
    this.rootPaths = next; this.rootRevision++;
    const entries = [...this.clients];
    const results = await Promise.allSettled(entries.map(([, client]) => client.notifyRootsChanged(signal)));
    return results.flatMap((result, index) => result.status === "rejected" ? [entries[index]![0]] : []);
  }
  private readonly serverInstructions = new Map<string, string>();
  instructions(): readonly McpServerInstructions[] { return [...this.serverInstructions].map(([server, text]) => ({ server, text })); }
  private readonly promptCatalogs = new Map<string, readonly McpPromptCommand[]>();
  private readonly promptRefreshes = new Map<string, { client: McpClient; promise: Promise<void>; dirty: boolean }>();
  readonly promptErrors = new Map<string, string>();
  prompts(): readonly McpPromptCommand[] { return [...[...this.promptCatalogs.values()].flat(), ...this.skillPrompts()]; }
  private readonly skillCatalogs = new Map<string, { readonly client: McpClient; readonly skills: readonly McpSkillEntry[]; readonly reader: McpSkillReader }>();
  readonly skillErrors = new Map<string, string>();
  private skillPrompts(): readonly McpPromptCommand[] {
    return [...this.skillCatalogs].flatMap(([name, { skills }]) => skillCommands(name, skills, (this.promptCatalogs.get(name) ?? []).map(prompt => prompt.name)));
  }
  private async refreshSkills(name: string, client: McpClient, signal?: AbortSignal): Promise<void> {
    if (!client.offersSkills() || this.env["TALOS_NO_SKILLS"] === "1" || this.env["TALOS_SKILL_COMMANDS"] === "0") return;
    try {
      const deadline = AbortSignal.timeout(10000), { skills, skipped } = parseSkillCatalog(await client.list("skills", signal ? AbortSignal.any([signal, deadline]) : deadline));
      if (this.clients.get(name) !== client || signal?.aborted) return;
      this.skillCatalogs.set(name, { client, skills, reader: new McpSkillReader() });
      if (skipped) this.skillErrors.set(name, `${skipped} skill del server ignorate perché non valide`); else this.skillErrors.delete(name);
    } catch { if (this.clients.get(name) === client) this.skillErrors.set(name, "Elenco delle skill MCP non disponibile"); }
  }
  async readSkill(name: string, uri: string, file: string | undefined, signal: AbortSignal): Promise<McpSkillText> {
    const client = this.clients.get(name), catalog = this.skillCatalogs.get(name);
    if (!client || catalog?.client !== client) throw new Error("Il server MCP non offre skill");
    return file === undefined ? catalog.reader.load(client, uri, signal) : catalog.reader.file(client, uri, file, signal);
  }
  private refreshPrompts(name: string, client: McpClient, signal?: AbortSignal): Promise<void> {
    if (!client.supports("prompts")) return Promise.resolve();
    const prior = this.promptRefreshes.get(name); if (prior?.client === client) { prior.dirty = true; return prior.promise; }
    const entry = { client, promise: Promise.resolve(), dirty: false };
    entry.promise = (async () => {
      try {
        const deadline = AbortSignal.timeout(10000), rows = await client.list("prompts", signal ? AbortSignal.any([signal, deadline]) : deadline);
        const catalog = normalizePromptCatalog(name, rows);
        if (this.clients.get(name) === client && !signal?.aborted) { this.promptCatalogs.set(name, catalog); this.promptErrors.delete(name); }
      } catch { if (this.clients.get(name) === client) this.promptErrors.set(name, "Catalogo prompt non aggiornato; conservata l’ultima versione valida."); }
      finally {
        if (this.promptRefreshes.get(name) === entry) this.promptRefreshes.delete(name);
        if (entry.dirty && this.clients.get(name) === client && !signal?.aborted) void this.refreshPrompts(name, client, signal);
      }
    })();
    this.promptRefreshes.set(name, entry); return entry.promise;
  }
  private epoch = 0;
  private readonly connectingClients = new Map<string, McpClient>();
  private readonly serverEpoch = new Map<string, number>();
  private readonly channels = new Map<string, Set<string>>();
  private channelKey(server: string): string { return createHash("sha256").update(JSON.stringify([this.cwd, server, this.configurations()[server]])).digest("hex"); }
  private channelFile(): string { return join(talosConfigDir(this.env), "mcp-channels.json"); }
  private restoreChannel(server: string): void {
    if (!this.persistentChannels || this.env["TALOS_NO_GLOBAL_CONFIG"] === "1") return;
    const raw = readConfigObject(this.channelFile())[this.channelKey(server)];
    if (Array.isArray(raw)) this.channels.set(server, new Set(raw.filter((value): value is string => typeof value === "string" && value.length <= 200).slice(0, 200)));
  }
  channelEnabled(server: string, sessionId: string): boolean { return this.channels.get(server)?.has(sessionId) ?? false; }
  setChannel(server: string, sessionId: string, enabled: boolean): void {
    if (!this.connected(server)) throw new Error("Server MCP non connesso");
    if (!sessionId || sessionId.length > 200) throw new Error("Sessione del canale non valida");
    const sessions = new Set(this.channels.get(server) ?? []);
    if (enabled) sessions.add(sessionId); else sessions.delete(sessionId);
    if (this.persistentChannels && this.env["TALOS_NO_GLOBAL_CONFIG"] !== "1") updateConfigObject(this.channelFile(), current => {
      const raw = current[this.channelKey(server)], merged = new Set(Array.isArray(raw) ? raw.filter((value): value is string => typeof value === "string") : []);
      if (enabled) merged.add(sessionId); else merged.delete(sessionId);
      if (merged.size > 200) throw new Error("Troppi collegamenti di sessione al canale");
      return { ...current, [this.channelKey(server)]: [...merged] };
    });
    if (sessions.size) this.channels.set(server, sessions); else this.channels.delete(server);
  }
  private readonly reconnecting = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly clients = new Map<string, McpClient>();
  private readonly registered = new Set<string>();
  private readonly resting = new Map<string, string>();
  private readonly waking = new Map<string, Promise<McpClient>>();
  onDemand(name: string): boolean { return this.resting.has(name) && !this.clients.has(name); }
  available(name: string): boolean { return this.connected(name) || this.onDemand(name); }
  private firstUse(config: McpConnectionConfig): boolean { return this.persistentChannels && startsOnFirstUse(config, this.env); }
  private rest(name: string, config: McpConnectionConfig, fingerprint: string): boolean {
    if (!this.firstUse(config)) return false;
    this.restoreChannel(name);
    if (this.channels.get(name)?.size) return false;
    const saved = readSavedCatalog({ name, cwd: this.cwd, config, env: this.env });
    if (!saved || saved.needsConnection) return false;
    try { this.installTools(name, undefined, saved.tools); } catch { return false; }
    if (saved.instructions) this.serverInstructions.set(name, saved.instructions);
    this.promptCatalogs.set(name, saved.prompts); this.resting.set(name, fingerprint);
    this.errors.delete(name); this.authRequired.delete(name);
    return true;
  }
  private remember(name: string, config: McpConnectionConfig, client: McpClient, tools: readonly McpToolDefinition[]): void {
    if (this.firstUse(config) && this.clients.get(name) === client)
      saveCatalog({ name, cwd: this.cwd, config, env: this.env }, { tools, prompts: this.promptCatalogs.get(name) ?? [], needsConnection: client.needsConnection(), instructions: client.instructions });
  }
  private async wake(name: string, signal: AbortSignal): Promise<McpClient> {
    const ready = this.clients.get(name); if (ready) return ready;
    const fingerprint = this.resting.get(name); if (fingerprint === undefined) throw new Error("Server MCP non connesso");
    const current = this.configurations()[name];
    if (!current || current.enabled === false || JSON.stringify(current) !== fingerprint) { this.disconnect(name); throw new Error(`Il server MCP ${name} è cambiato o non è più permesso: ricollegalo da /mcp`); }
    const starting = this.waking.get(name) ?? this.reload(undefined, undefined, name).then(() => {
      const client = this.clients.get(name);
      if (!client) throw new Error(`Il server MCP ${name} non si è avviato: ${this.errors.get(name) ?? "controlla la configurazione in /mcp"}`);
      return client;
    }).finally(() => { this.waking.delete(name); });
    this.waking.set(name, starting);
    let abort = (): void => {};
    const stopped = new Promise<never>((_, reject) => { abort = () => reject(new Error("Avvio del server MCP interrotto")); signal.addEventListener("abort", abort, { once: true }); if (signal.aborted) abort(); });
    try { return await Promise.race([starting, stopped]); } finally { signal.removeEventListener("abort", abort); }
  }
  readonly errors = new Map<string, string>();
  readonly authRequired = new Map<string, string>();
  private readonly refreshing = new Map<string, Promise<void>>();
  private authenticateWith?: (name: string, signal: AbortSignal) => Promise<void>;
  setAuthenticationHandler(handler: (name: string, signal: AbortSignal) => Promise<void>): void { this.authenticateWith = handler; }
  private samplingModel?: SamplingModel;
  private readonly samplingUsed = new Map<string, number>();
  setSamplingModel(model: SamplingModel): void { if (samplingEnabled(this.env)) this.samplingModel = model; }
  interaction(server: string, ctx: Pick<ToolContext, "ask" | "emitLifecycle" | "permissionDecision" | "signal" | "sessionId" | "sessionDir">): McpInteraction | undefined {
    const model = this.samplingModel, key = JSON.stringify([server, ctx.sessionId ?? ""]);
    if (!ctx.ask && !ctx.emitLifecycle && !model) return undefined;
    return {
      ...(ctx.sessionId ? { owner: ctx.sessionId } : {}),
      elicitationHook: (event, data, signal) => ctx.emitLifecycle?.(event, { ...data, mcp_server_name: server }, signal) ?? Promise.resolve([]),
      prompt: (label, secret, signal) => secret ? Promise.resolve(null) : ctx.ask?.(label, undefined, AbortSignal.any([signal, ctx.signal])) ?? Promise.resolve(null),
      ...(model ? { sampling: (params, signal) => runSampling(params, { server, env: this.env, model, ctx, takeRequest: () => {
        const used = (this.samplingUsed.get(key) ?? 0) + 1; this.samplingUsed.set(key, used); return used;
      } }, signal) } : {}),
    };
  }
  async authenticate(name: string, signal: AbortSignal): Promise<boolean> {
    if (!this.authenticateWith) return false;
    await this.authenticateWith(name, signal); return true;
  }
  constructor(private readonly registry: ToolRegistry, private readonly env: NodeJS.ProcessEnv, private readonly cwd: string,
    private readonly source?: () => ReturnType<typeof configuredMcpServers>, private readonly persistentChannels = true) { this.rootPaths = Object.freeze([cwd]); }
  configurations(): Readonly<Record<string, McpConnectionConfig>> { return permittedMcpServers(this.env, this.source ? this.source() : configuredMcpServers(this.env)); }
  connected(name: string): boolean { return this.clients.has(name); }
  eventsFor(name: string): import("./events.js").McpEvents {
    const client = this.clients.get(name);
    if (!client) throw new Error("Server MCP non connesso");
    if (!client.offersEvents()) throw new Error(`Il server MCP ${name} non offre eventi (estensione io.modelcontextprotocol/events)`);
    return client.events;
  }
  eventSubscriptions(sessionId: string): readonly import("./events.js").McpEventSubscription[] { return [...this.clients.values()].flatMap(client => client.events.listSubscriptions(sessionId)); }
  disconnect(name: string): void {
    this.resting.delete(name); this.serverInstructions.delete(name);
    this.promptCatalogs.delete(name); this.skillCatalogs.delete(name); this.skillErrors.delete(name); this.promptRefreshes.delete(name); this.promptErrors.delete(name);
    this.serverEpoch.set(name, (this.serverEpoch.get(name) ?? 0) + 1);
    const client = this.clients.get(name); this.clients.delete(name); client?.close();
    const pending = this.connectingClients.get(name); this.connectingClients.delete(name); pending?.close();
    for (const tool of [...this.registered]) if (tool.startsWith(`mcp__${name}__`)) { this.registry.remove(tool); this.registered.delete(tool); }
  }
  async reconnect(name: string, signal?: AbortSignal, interaction?: McpInteraction): Promise<void> {
    const timer = this.reconnecting.get(name); if (timer) clearTimeout(timer); this.reconnecting.delete(name);
    this.disconnect(name); this.errors.delete(name); this.authRequired.delete(name); await this.reload(signal, interaction, name);
  }
  private taskManager(server: string): McpTasks {
    const connected = this.clients.get(server); if (connected) return connected.tasks;
    const raw = this.configurations()[server]; if (!raw) throw new Error("Server MCP non configurato");
    const config = normalizeMcpConfig(raw);
    return new McpTasks(server, async () => { throw new Error("Server MCP non connesso"); }, AbortSignal.abort(), this.cwd, this.env, JSON.stringify(config));
  }
  tasks(sessionId: string) { return Object.keys(this.configurations()).flatMap(server => { try { return this.taskManager(server).list(sessionId); } catch { return []; } }); }
  taskResult(server: string, taskId: string, sessionId: string, offset?: number) { return this.taskManager(server).result(taskId, sessionId, offset); }
  async resumeTask(server: string, taskId: string, sessionId: string, interaction?: McpInteraction, signal?: AbortSignal): Promise<void> {
    if (!this.connected(server)) await this.reconnect(server, signal, interaction);
    const client = this.clients.get(server); if (!client) throw new Error(this.authRequired.has(server) ? "Completa l’autenticazione in /mcp prima di riprendere il task" : "Server MCP non connesso");
    await client.tasks.resume(taskId, sessionId, interaction);
  }
  async cancelTask(server: string, taskId: string, sessionId: string, signal: AbortSignal): Promise<void> {
    const before = this.taskManager(server).list(sessionId).find(task => task.id === taskId); if (!before) throw new Error("Task MCP non appartenente alla sessione");
    if (["completed", "failed", "cancelled"].includes(before.status)) return;
    if (!this.connected(server)) await this.reconnect(server, signal);
    const client = this.clients.get(server); if (!client) throw new Error("Server MCP non connesso; completa l’accesso da /mcp");
    await client.tasks.cancel(taskId, sessionId, signal);
  }
  private scheduleReconnect(name: string, attempt = 0): void {
    if (attempt >= 5 || this.reconnecting.has(name) || this.authRequired.has(name)) return;
    const epoch = this.epoch;
    const timer = setTimeout(() => {
      this.reconnecting.delete(name);
      if (epoch !== this.epoch || !this.configurations()[name]?.url || this.configurations()[name]?.enabled === false) return;
      void this.reload(undefined, undefined, name).then(() => { if (!this.connected(name)) this.scheduleReconnect(name, attempt + 1); }).catch(() => this.scheduleReconnect(name, attempt + 1));
    }, 1000 * 2 ** attempt);
    timer.unref(); this.reconnecting.set(name, timer);
  }
  async catalog(name: string, kind: "resources" | "prompts" | "resourceTemplates", signal: AbortSignal) {
    return (await this.wake(name, signal)).list(kind, signal);
  }
  async readResource(name: string, uri: string, signal: AbortSignal) {
    return (await this.wake(name, signal)).readResource(uri, signal);
  }
  async getPrompt(server: string, name: string, args: Record<string, string>, signal: AbortSignal) {
    return (await this.wake(server, signal)).getPrompt(name, args, signal);
  }
  private installTools(name: string, connectedClient: McpClient | undefined, tools: readonly McpToolDefinition[]): void {
    const excluded = new Set((this.env["TALOS_EXCLUDE_TOOLS"] ?? "").split(",").map(name => name.trim()));
    const entries = tools.filter(tool => !excluded.has(`mcp__${name}__${tool.name}`));
    const names = entries.map(tool => `mcp__${name}__${tool.name}`);
    if (new Set(names).size !== names.length) throw new Error("Catalogo MCP con nomi duplicati");
    for (const id of names) if (this.registry.get(id) && !this.registered.has(id)) throw new Error("Nome strumento già registrato");
    for (const id of [...this.registered]) if (id.startsWith(`mcp__${name}__`)) { this.registry.remove(id); this.registered.delete(id); }
    const visible = this.configurations()[name]?.alwaysLoad === true;
    for (const tool of entries) {
      const id = `mcp__${name}__${tool.name}`;
      this.registry.register({ name: id, ...(visible && NATIVE_NAME.test(id) ? { alwaysLoad: true } : {}), connector: { server: name, tool: tool.name, managedPermissions: () => managedPolicyPath(this.env) }, description: tool.description ?? "", inputSchema: tool.inputSchema,
        handler: async (args, ctx) => {
          if (!await ctx.confirm(id, `${name} · ${tool.name}\n${JSON.stringify(args)}`, ctx.signal))
            return { content: [{ type: "text" as const, text: "Azione MCP non autorizzata" }], isError: true };
          await authorizeConnector({ ...ctx, tools: ctx.tools ?? this.registry }, { type: "tool_call", id: "mcp-connector", name: id, input: args });
          const interaction = this.interaction(name, ctx), client = connectedClient ?? await this.wake(name, ctx.signal);
          if (!connectedClient && !this.registered.has(id)) return { content: [{ type: "text" as const, text: `Il server MCP ${name} non offre più questo strumento: l'elenco è stato aggiornato` }], isError: true };
          const { sessionId } = ctx, afterMs = sessionId && !ctx.kingdom && runtimeEvents.listening ? backgroundAfterMs(this.env) : undefined;
          return callOrContinue({ afterMs, signal: ctx.signal, onOutput: ctx.onToolOutput, adopt: (pending, stop) => client.tasks.adopt(tool.name, pending, sessionId!, stop), run: async (signal, onOutput) => {
          const call = (target: McpClient) => target.call(tool.name, args, signal, interaction, sessionId, onOutput, afterMs === undefined ? undefined : MCP_BACKGROUND_IDLE_MS);
          try { return await call(client); }
          catch (error) { if (error instanceof McpAuthRequired) {
            this.authRequired.set(name, error.challenge); this.errors.set(name, error.message);
            if (await offerMcpSignIn(name, { ask: ctx.ask, authenticate: this.authenticateWith ? signal => this.authenticate(name, signal) : undefined, signal })) {
              const fresh = this.clients.get(name);
              if (fresh) return await call(fresh);
            }
          } else if (this.configurations()[name]?.url && !signal.aborted && this.clients.get(name) === client) { this.disconnect(name); this.errors.set(name, "Connessione interrotta: esito della chiamata da verificare prima di ripeterla"); this.scheduleReconnect(name); } throw error; }
          } }, taskId => backgroundNotice(taskId, name, tool.name));
        } }, true);
      this.registered.add(id);
    }
  }
  private refreshCatalog(name: string, client: McpClient): void {
    const previous = this.refreshing.get(name) ?? Promise.resolve();
    const next = previous.catch(() => {}).then(async () => {
      if (this.clients.get(name) !== client) return;
      const entries = await client.list("tools");
      const tools = entries.flatMap(tool => typeof tool["name"] === "string" && /^[\w.-]{1,100}$/.test(tool["name"])
        ? [{ name: tool["name"], description: String(tool["description"] ?? ""), inputSchema: recordOrEmpty(tool["inputSchema"]) }] : []);
      if (this.clients.get(name) !== client) return;
      this.installTools(name, client, tools); this.remember(name, normalizeMcpConfig(this.configurations()[name]), client, tools);
    }).catch(() => { if (this.clients.get(name) === client) this.errors.set(name, "Aggiornamento catalogo MCP non riuscito; il catalogo precedente è conservato"); });
    this.refreshing.set(name, next);
    void next.finally(() => { if (this.refreshing.get(name) === next) this.refreshing.delete(name); });
  }
  async reload(signal?: AbortSignal, interaction?: McpInteraction, only?: string): Promise<void> {
    const epoch = this.epoch;
    let servers: ReturnType<typeof configuredMcpServers>;
    try { servers = this.configurations(); this.errors.delete("config"); }
    catch { this.errors.set("config", "Configurazione MCP non leggibile: controlla mcp.json"); return; }
    for (const name of new Set([...this.clients.keys(), ...this.connectingClients.keys(), ...this.resting.keys()])) if (!servers[name] || servers[name].enabled === false) this.disconnect(name);
    for (const name of [...this.errors.keys()]) if (!servers[name] && name !== "config") { this.errors.delete(name); this.authRequired.delete(name); }
    for (const [name, raw] of Object.entries(servers)) {
      if (only && name !== only || raw.enabled === false) continue;
      if (this.clients.has(name)) continue;
      if (this.resting.has(name) && JSON.stringify(raw) !== this.resting.get(name)) this.disconnect(name);
      if (this.resting.has(name) && !only) continue;
      if (signal?.aborted) return;
      let config: McpConnectionConfig;
      try { config = normalizeMcpConfig(raw); mcpOAuthConfig(config, this.env); } catch { this.errors.set(name, "Configurazione MCP non valida o variabile d'ambiente mancante"); continue; }
      if (!only && this.rest(name, config, JSON.stringify(raw))) continue;
      const generation = (this.serverEpoch.get(name) ?? 0) + 1; this.serverEpoch.set(name, generation);
      this.connectingClients.get(name)?.close();
      const fingerprint = JSON.stringify(raw);
      const rootsAtStart = this.rootRevision;
      const client = new McpClient(config, this.env, this.cwd, name, interaction, () => {
        if (this.clients.get(name) === client) { this.disconnect(name); if (this.rest(name, config, fingerprint)) return; this.errors.set(name, "Server MCP disconnesso; riconnessione in corso"); if (config.url) this.scheduleReconnect(name); }
      }, () => mcpRoots(this.cwd, this.rootPaths), this.samplingModel !== undefined);
      this.connectingClients.set(name, client);
      try {
        const tools = await client.connect(signal);
        if (epoch !== this.epoch || generation !== this.serverEpoch.get(name) || signal?.aborted || this.configurations()[name]?.enabled === false || JSON.stringify(this.configurations()[name]) !== fingerprint) { client.close(); continue; }
        this.installTools(name, client, tools);
        this.restoreChannel(name);
        client.onNotification((method, data) => {
          if (method === "notifications/tools/list_changed") this.refreshCatalog(name, client);
          if (method === "notifications/prompts/list_changed") void this.refreshPrompts(name, client);
          if (method === "notifications/claude/channel" && JSON.stringify(data).length <= 48000) for (const session of this.channels.get(name) ?? []) runtimeEvents.publish(session, "mcp_channel", { server: name, data });
        });
        if (client.instructions) this.serverInstructions.set(name, client.instructions); else this.serverInstructions.delete(name);
        this.clients.set(name, client); this.resting.delete(name); this.errors.delete(name); this.authRequired.delete(name);
        if (rootsAtStart !== this.rootRevision) { try { await client.notifyRootsChanged(signal); } catch { if (this.clients.get(name) === client) this.errors.set(name, "Notifica root MCP non inviata; elenco aggiornato al prossimo roots/list"); } }
        await this.refreshPrompts(name, client, signal);
        this.remember(name, config, client, tools);
        await this.refreshSkills(name, client, signal);
      } catch (error) { client.close();
        if (epoch !== this.epoch || generation !== this.serverEpoch.get(name) || signal?.aborted) continue;
        if (error instanceof McpAuthRequired) { this.authRequired.set(name, error.challenge); this.errors.set(name, error.message); }
        else if (startupExpired(error)) this.errors.set(name, `Il server non ha risposto entro ${Math.round((config.startupTimeout ?? MCP_STARTUP_MS) / 100) / 10} secondi; se è lento ad avviarsi aumenta startupTimeout nella sua configurazione`);
        else this.errors.set(name, "Connessione non riuscita; controlla comando, ambiente e autenticazione in /mcp"); }
      finally { if (this.connectingClients.get(name) === client) this.connectingClients.delete(name); }
    }
  }
  close(): void {
    this.serverInstructions.clear(); this.promptCatalogs.clear(); this.skillCatalogs.clear(); this.skillErrors.clear(); this.promptRefreshes.clear(); this.promptErrors.clear();
    this.epoch++; this.serverEpoch.clear(); this.channels.clear(); for (const timer of this.reconnecting.values()) clearTimeout(timer); this.reconnecting.clear();
    for (const client of this.connectingClients.values()) client.close(); this.connectingClients.clear();
    for (const client of this.clients.values()) client.close();
    for (const name of this.registered) this.registry.remove(name);
    this.clients.clear(); this.registered.clear(); this.resting.clear();
  }
}
