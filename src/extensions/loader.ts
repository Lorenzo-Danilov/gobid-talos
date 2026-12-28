import { errorText } from "../core/values.js";
import { safeMode } from "../core/safe-mode.js";
import {loadNativeExtensionEntry} from "../plugins/native-entry.js";
import { talosConfigDir } from "../core/env-paths.js";
import { invalidateToolDescriptions } from "./tool-descriptions.js";
import { readdirSync, existsSync } from "node:fs";
import { httpAuthorizationVault } from "../tools/http-authorization.js";
import { join, resolve, basename, dirname } from "node:path";
import { pathToFileURL } from "node:url";
import { spawn } from "node:child_process";
import type { Tool, ToolHandlerOutput } from "../core/types.js";
import type { ToolRegistry } from "../tools/registry.js";
import { installCodeGraphRuntime } from "../gobidgroup/code-graph-runtime.js";
import { ExtensionSettingsStore } from "./settings.js";
import { ConfigurationRegistry } from "./configuration.js";
import { describeCommands, type CommandDescription } from "./command-descriptions.js";
import { CommandQueue } from "./command-queue.js";
import { commandRunTool, type CommandRunner } from "./command-service.js";
import { modLifecycle } from "./mod-lifecycle.js";
import { promptSubmitTool } from "./prompt-service.js";
import { EnvironmentAccess } from "./environment.js";
import { hookToolContext } from "../hooks/tool-context.js";
import type {
  Extension,
  ExtensionApi,
  ExtensionContext,
  ExtensionEvents,
  ExtensionUi,
  EventHandler,
  EventName,
  EventOutcome,
  FlagDef,
  MessageRenderer,
  ShortcutDef,
  SlashCommand,
  CustomProviderConfig,
  PiCommandOptions,
  PiFlagOptions,
  PiShortcutOptions,
  PiToolDefinition,
  PiExecOptions,
  PiExecResult,
} from "./types.js";

export interface HostBindings {
  readonly promptBox?: import("./types.js").ExtensionPromptBox;
  readonly abortTurn?: (source: "user" | "session" | "system") => boolean;
  readonly modTheme?: import("./types.js").ExtensionModTheme;
  readonly recordCommandOutput?: (plugin: string, text: string) => void | Promise<void>;
  readonly startQueuedCommand?: (task: (signal: AbortSignal) => Promise<void>) => Promise<boolean>;
  readonly recordCommandContext?: (plugin: string, context: readonly string[]) => void | Promise<void>;
  readonly environment?: () => NodeJS.ProcessEnv;
  readonly commandRunner?: CommandRunner;
  readonly commandCatalog?: () => readonly CommandDescription[];
  readonly createToolContext?: (signal: AbortSignal, ui: ExtensionUi) => import("../core/types.js").ToolContext;
  readonly ui?: ExtensionUi;
  readonly mode?: ExtensionContext["mode"];
  readonly isProjectTrusted?: () => boolean;
  readonly contextUsage?: () => { tokens: number; window: number };
  readonly systemPrompt?: () => string;
  readonly registerProvider?: (name: string, config: CustomProviderConfig) => void;
  readonly unregisterProvider?: (name: string) => void;
  readonly setSessionName?: (name: string) => void;
  readonly setLabel?: (entryId: string, label: string) => void;
  readonly appendEntry?: (customType: string, data?: unknown) => void;
  readonly sessionEntries?: () => readonly import("../core/session.js").SessionNode[];
  readonly sessionLeafId?: () => string | null;
}

export interface ExtensionInfo {
  readonly id: string;
  readonly path?: string;
  readonly scope?: "project" | "user";
  readonly error?: string;
  readonly shadowedBy?: string;
  readonly enabled: boolean;
  readonly loaded: boolean;
  readonly tools: readonly string[];
  readonly commands: readonly string[];
  readonly shortcuts: readonly string[];
  readonly flags: readonly string[];
  readonly renderers: readonly string[];
  readonly providers: readonly string[];
  readonly events: readonly string[];
  readonly systemHooks: number;
  readonly options: Record<string, unknown>;
}

export interface SkillExtensionSource { readonly id: string; readonly path: string; readonly digest: string; readonly scope: "project" | "user" }

const headlessUi: ExtensionUi = {
  confirm: async () => false,
  select: async () => null,
  input: async () => null,
  notify: (message, type) => process.stderr.write(`[ext:${type ?? "info"}] ${message}\n`),
  setStatus: () => {},
  setWidget: () => {},
};

function contentText(content: string | readonly { readonly type: string; readonly text?: string }[]): string {
  if (typeof content === "string") return content;
  return content.filter((part) => part.type === "text").map((part) => part.text ?? "").join("\n");
}

function execForExtension(command: string, args: readonly string[], options: PiExecOptions = {}): Promise<PiExecResult> {
  return new Promise((done) => {
    const child = spawn(command, [...args], {
      cwd: options.cwd,
      env: options.env ? { ...process.env, ...options.env } : process.env,
      windowsHide: true,
      signal: options.signal,
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const finish = (code: number, killed: boolean) => {
      if (settled) return;
      settled = true;
      done({ stdout, stderr, code, killed });
    };
    child.stdout?.on("data", (chunk: Buffer | string) => { stdout += chunk.toString(); });
    child.stderr?.on("data", (chunk: Buffer | string) => { stderr += chunk.toString(); });
    child.on("error", (error) => { stderr += error.message; finish(-1, child.killed); });
    child.on("close", (code) => finish(code ?? -1, child.killed));
    if (options.timeout && options.timeout > 0) {
      const timer = setTimeout(() => child.kill(), options.timeout);
      child.once("close", () => clearTimeout(timer));
    }
  });
}

interface PerExt {
  cleanups: (() => void)[];
  tools: Set<string>;
  commands: Set<string>;
  shortcuts: Set<string>;
  flags: Set<string>;
  renderers: Set<string>;
  providers: Set<string>;
  handlers: { event: EventName; handler: EventHandler<EventName> }[];
  systemHooks: ((base: string) => string)[];
}

function emptyPerExt(): PerExt {
  return {
    cleanups: [],
    tools: new Set(),
    commands: new Set(),
    shortcuts: new Set(),
    flags: new Set(),
    renderers: new Set(),
    providers: new Set(),
    handlers: [],
    systemHooks: [],
  };
}

export class ExtensionHost {
  currentContext(): ExtensionContext { return this.ctx(); }
  logs(): readonly string[] { return this.logLines; }
  private record(message: string): void {
    this.logLines = [...this.logLines.slice(-199), message];
    if (process.env["TALOS_EXTENSION_LOG"] === "1") process.stderr.write(`[ext] ${message}\n`);
  }
  recordCommandOutput(plugin: string, text: string): void | Promise<void> { return this.ctx().recordCommandOutput?.(plugin, text); }
  async drainCommands(): Promise<void> { if (this.bindings.startQueuedCommand) await this.commandQueue.drain(task => this.bindings.startQueuedCommand!(task)); }
  private readonly environmentAccess: EnvironmentAccess;
  readonly commandQueue = new CommandQueue(() => this.scheduleCommandDrain(0));
  private commandDrainTimer?: ReturnType<typeof setTimeout>;
  scheduleCommandDrain(delay = 50): void {
    if (this.commandDrainTimer || this.commandQueue.isClosed) return;
    this.commandDrainTimer = setTimeout(() => {
      this.commandDrainTimer = undefined;
      void this.drainCommands().catch(() => {}).finally(() => { if (this.commandQueue.pending) this.scheduleCommandDrain(); });
    }, delay);
    this.commandDrainTimer.unref?.();
  }
  commandRevision = 0;
  async listCommands(signal: AbortSignal) {
    const extra = [...this.commands.values()].map(command => {
      const owner = [...this.perExt].find(([, slot]) => slot.commands.has(command.name))?.[0];
      return { name: command.name, description: command.description, source: "plugin", immediate: command.immediate ?? false, ...(command.argumentHint ? { argumentHint: command.argumentHint } : {}), ...(owner ? { plugin: owner.replace(/^plugin:/, "") } : {}) };
    });
    const catalog = new Map([...(this.bindings.commandCatalog?.() ?? []), ...extra].map(command => [command.name, command]));
    return describeCommands([...catalog.values()], this.tools.middleware, signal);
  }
  readonly configuration: ConfigurationRegistry;
  readonly providerDefinitions = new Map<string, CustomProviderConfig>();
  readonly commands = new Map<string, SlashCommand>();
  readonly shortcuts = new Map<string, ShortcutDef>();
  readonly flags = new Map<string, FlagDef>();
  readonly renderers = new Map<string, MessageRenderer>();
  readonly pendingUserMessages: string[] = [];
  readonly pendingMessages: { content: string; display: boolean }[] = [];
  private readonly systemHooks: ((base: string) => string)[] = [];
  private readonly systemAppends: string[] = [];
  private readonly handlers = new Map<EventName, EventHandler<EventName>[]>();
  private readonly piFlagValues = new Map<string, boolean | string>();
  private readonly sharedEvents = new Map<string, Set<(data: unknown) => void>>();
  private bindings: HostBindings = {};
  private logLines: readonly string[] = [];

  private readonly perExt = new Map<string, PerExt>();
  private currentExt: string | null = null;
  private readonly bundles = new Map<string, Extension>();
  workerGuard?: Pick<ExtensionHost, "emit" | "hasHandlers">;
  private knownFiles: string[] = [];
  private settings: ExtensionSettingsStore;
  private userSettings?: ExtensionSettingsStore;
  private projectExtensionsAllowed = true;
  private readonly extensionFiles = new Map<string, {path: string; scope: "project" | "user"; shadowedBy?: string}>();
  private readonly extensionErrors = new Map<string, string>();
  private readonly skillSources = new Map<string, SkillExtensionSource>();
  logLine(message: string): void { this.record(message); }
  async syncSkillExtensions(sources: readonly SkillExtensionSource[]): Promise<void> {
    const wanted = new Map(sources.map(source => [source.id, source]));
    for (const [id, source] of [...this.skillSources]) {
      if (wanted.get(id)?.digest === source.digest && wanted.get(id)?.path === source.path) continue;
      this.unloadOne(id); this.bundles.delete(id); this.skillSources.delete(id); this.extensionErrors.delete(id);
    }
    for (const source of sources) {
      if (this.skillSources.has(source.id)) continue;
      this.skillSources.set(source.id, source);
      if (source.scope === "user" && this.extensionEnv) this.userSettings ??= ExtensionSettingsStore.openDirectory(talosConfigDir(this.extensionEnv));
      await this.startSkillExtension(source);
    }
  }
  private async startSkillExtension(source: SkillExtensionSource): Promise<void> {
    this.extensionErrors.delete(source.id);
    if (!this.settingsFor(source.id).isEnabled(source.id)) return;
    try { await this.setBundle(source.id, api => loadNativeExtensionEntry(dirname(source.path), source.path, api, new AbortController().signal, true)); }
    catch (error) { this.extensionErrors.set(source.id, errorText(error)); }
    finally { this.bundles.delete(source.id); }
  }
  copyOptions(from: string, to: SkillExtensionSource["id"], scope: "project" | "user"): void {
    const target = scope === "user" && this.userSettings ? this.userSettings : this.settings;
    for (const [key, value] of Object.entries(this.settingsFor(from).options(from))) target.setOption(to, key, value);
  }
  private settingsFor(id: string): ExtensionSettingsStore {
    return (id.startsWith("user:") || this.skillSources.get(id)?.scope === "user") && this.userSettings ? this.userSettings : this.settings;
  }
  extensionDirectory(scope: "project" | "user"): string {
    if (scope === "project") return join(this.cwd, ".talos", "extensions");
    if (!this.extensionEnv || this.extensionEnv["TALOS_NO_GLOBAL_CONFIG"] === "1") throw new Error("Estensioni globali non disponibili in questo host");
    return join(talosConfigDir(this.extensionEnv), "extensions");
  }
  async reloadFile(name: string, scope: "project" | "user"): Promise<ExtensionInfo> {
    if (!/^[^/\\\x00-\x1f]+\.(?:ts|js|mjs)$/.test(name)) throw new Error("Nome file estensione non valido");
    if (scope === "project" && (!this.projectExtensionsAllowed || this.bindings.isProjectTrusted?.() === false)) throw new Error("Estensioni del progetto non fidate");
    const path = join(this.extensionDirectory(scope), name), id = scope === "user" ? `user:${name}` : name;
    if (!existsSync(path)) throw new Error("File estensione non trovato: " + path);
    if (scope === "user") this.userSettings = ExtensionSettingsStore.openDirectory(talosConfigDir(this.extensionEnv!));
    this.extensionFiles.set(id, {path, scope});
    if (!this.knownFiles.includes(id)) this.knownFiles = [...this.knownFiles, id].sort();
    this.unloadOne(id); this.extensionErrors.delete(id);
    if (scope === "project" && this.extensionFiles.has(`user:${name}`)) {
      this.unloadOne(`user:${name}`);
      this.extensionFiles.set(`user:${name}`, {...this.extensionFiles.get(`user:${name}`)!, shadowedBy: name});
    }
    const shadowed = scope === "user" && this.projectExtensionsAllowed && existsSync(join(this.extensionDirectory("project"), name));
    if (shadowed) this.extensionFiles.set(id, {path, scope, shadowedBy: name});
    if (!shadowed && this.settingsFor(id).isEnabled(id)) {
      const previous = this.currentExt; this.currentExt = id;
      try { await this.loadModule(path, true); }
      catch (error) { this.unloadOne(id); this.extensionErrors.set(id, errorText(error)); }
      finally { this.currentExt = previous; }
    }
    return this.inventory().find(entry => entry.id === id)!;
  }

  constructor(
    private readonly tools: ToolRegistry,
    private readonly cwd: string,
    private readonly extensionEnv?: NodeJS.ProcessEnv,
  ) {
    this.configuration = new ConfigurationRegistry(tools.middleware);
    this.environmentAccess = new EnvironmentAccess(tools.middleware, () => this.bindings.environment?.(), () => hookToolContext.getStore()?.revalidatePermissionCall);
    for (const tool of this.environmentAccess.tools()) tools.register(tool, true);
    tools.register(commandRunTool(this.commandQueue, tools.middleware, () => this.bindings.commandRunner,
      () => hookToolContext.getStore()?.revalidatePermissionCall), true);
    tools.register(promptSubmitTool(this.commandQueue, tools.middleware, () => this.bindings.commandRunner), true);
    tools.register({ name: "configuration_set", pinnedInputKeys: ["key"], execution: "serial", description: "Modifica una riga delle impostazioni attraverso il suo writer, con consenso e policy correnti.",
      schema: { type: "object", properties: { key: { type: "string" }, value: {} }, required: ["key", "value"] },
      handler: async (input, ctx) => {
        const caller = tools.middleware.currentOrigin();
        const result = await this.configuration.set({ key: String(input.key), value: input.value }, { signal: ctx.signal,
          origin: { kind: "plugin", name: caller.plugin }, confirm: (detail, signal) => ctx.confirm("configuration_set", detail, signal),
          revalidate: () => hookToolContext.getStore()?.revalidatePermissionCall?.() });
        return JSON.stringify(result);
      } }, true);
    this.settings = ExtensionSettingsStore.open(cwd);
    installCodeGraphRuntime(tools);
  }

  bind(bindings: HostBindings): void {
    this.bindings = { ...this.bindings, ...bindings };
    if (bindings.startQueuedCommand && this.commandQueue.pending) this.scheduleCommandDrain(0);
  }

  private slot(): PerExt {
    if (!this.currentExt) return emptyPerExt();
    let s = this.perExt.get(this.currentExt);
    if (!s) {
      s = emptyPerExt();
      this.perExt.set(this.currentExt, s);
    }
    return s;
  }

  get currentMode(): import("./types.js").RunMode { return this.bindings.mode ?? "sdk"; }
  private ctx(): ExtensionContext {
    const b = this.bindings;
    const live = () => this.bindings;
    const base = b.systemPrompt?.() ?? "";
    return {
      cwd: this.cwd,
      get mode() { return live().mode ?? "sdk"; },
      configuration: this.configuration,
      ...(b.createToolContext ? { createToolContext: (signal: AbortSignal) => live().createToolContext!(signal, live().ui ?? headlessUi) } : {}),
      get hasUI() { return Boolean(live().ui); },
      isProjectTrusted: () => b.isProjectTrusted?.() ?? false,
      getContextUsage: () => b.contextUsage?.() ?? { tokens: 0, window: 0 },
      getSystemPrompt: () => base,
      getSystemPromptOptions: () => ({ base, appended: [...this.systemAppends] }),
      get ui() { return live().ui ?? headlessUi; },
      get promptBox() { return live().promptBox; },
      get abortTurn() { return live().abortTurn; },
      get modTheme() { return live().modTheme; },
      recordCommandContext: (plugin, context) => {
        const active = hookToolContext.getStore();
        const owned = active?.recordCommandContext ?? (active?.extensionContextFactory ? active.extensionContextFactory(active.signal).recordCommandContext : undefined);
        if (owned) return owned(plugin, context);
        if (active?.extensionContextFactory || !live().recordCommandContext) throw new Error("Contesto nascosto non disponibile nella conversazione corrente");
        return live().recordCommandContext!(plugin, context);
      },
      recordCommandOutput: (plugin, text) => {
        const active = hookToolContext.getStore();
        const owned = active?.recordCommandOutput ?? (active?.extensionContextFactory ? active.extensionContextFactory(active.signal).recordCommandOutput : undefined);
        if (owned) return owned(plugin, text);
        if (active?.extensionContextFactory) throw new Error("Output non disponibile nella conversazione corrente");
        return live().recordCommandOutput?.(plugin, text);
      },
      sessionManager: {
        entries: () => b.sessionEntries?.() ?? [],
        getBranch: () => b.sessionEntries?.() ?? [],
        getLeafId: () => b.sessionLeafId?.() ?? null,
      },
    };
  }

  private adaptTool(definition: Tool | PiToolDefinition): Tool {
    if ("handler" in definition) return definition;
    return {
      name: definition.name,
      title: definition.label ?? definition.title,
      description: definition.description,
      inputSchema: definition.parameters,
      ...(definition.outputSchema ? { outputSchema: definition.outputSchema } : {}),
      handler: async (input, toolCtx) => {
        const result = await definition.execute(
          `talos-${Date.now().toString(36)}`,
          input,
          toolCtx.signal,
          () => {},
          this.ctx(),
        );
        if (typeof result === "string") return result;
        if (result && typeof result === "object" && "details" in result && !("structuredContent" in result)) {
          const details = result.details;
          const structuredContent = details && typeof details === "object" && !Array.isArray(details)
            ? details as Record<string, unknown>
            : undefined;
          const normalized: ToolHandlerOutput = {
            ...(result.content ? { content: result.content } : {}),
            ...(structuredContent ? { structuredContent } : {}),
            ...(result.isError !== undefined ? { isError: result.isError } : {}),
          };
          return normalized;
        }
        return result;
      },
    };
  }

  private api(): ExtensionApi {
    const slot = this.slot();
    const extId = this.currentExt;
    return {
      cwd: this.cwd,
      listCommands: signal => this.listCommands(signal),
      registerEnvironmentAccess: (plugin, declarations, signal) => {
        signal?.throwIfAborted();
        const remove = this.environmentAccess.register(plugin, declarations);
        signal?.addEventListener("abort", remove, { once: true });
        slot.cleanups.push(() => { signal?.removeEventListener("abort", remove); remove(); });
        return ticket => this.environmentAccess.consume(plugin, ticket);
      },
      registerHttpAuthorizationOwner: (plugin, signal) => {
        signal.throwIfAborted();
        const remove = httpAuthorizationVault(this.tools)?.register(plugin) ?? (() => {});
        signal.addEventListener("abort", remove, { once: true });
        slot.cleanups.push(() => { signal.removeEventListener("abort", remove); remove(); });
      },
      invalidateCommands: () => { this.commandRevision++; },
      invalidateToolDescriptions: () => invalidateToolDescriptions(this.tools.middleware),
      registerTool: (definition: Tool | PiToolDefinition) => {
        const tool = this.adaptTool(definition);
        if (extId?.startsWith("skill:") && this.tools.get(tool.name) && !slot.tools.has(tool.name)) throw new Error(`lo strumento ${tool.name} esiste gia'`);
        this.tools.register(tool, tool._meta?.["talos.isDeferred"] === true);
        slot.tools.add(tool.name);
      },
      registerConfigRow: row => {
        const plugin = extId?.replace(/^plugin:/, "") ?? "extension";
        slot.cleanups.push(this.configuration.register({ ...row, provider: { plugin, tier: "user" } }));
      },
      currentContext: () => this.ctx(),
      onDispose: cleanup => { slot.cleanups.push(cleanup); },
      middleware: {
        registry: this.tools.middleware,
        register: (event, handler, options) => { const { catcher, ...registration } = options; slot.cleanups.push(this.tools.middleware.register(event, (input, next) => handler(input, next, this.ctx()), {
          ...registration, ...(catcher ? { catcher: (input, next) => catcher(input, next, this.ctx()) } : {}),
        })); this.commandRevision++; },
        dispatch: (event, input, core, options) => this.tools.middleware.dispatch(event, input, core, options),
        has: event => this.tools.middleware.has(event),
        isDispatching: event => this.tools.middleware.isDispatching(event),
        currentOwner: () => this.tools.middleware.currentOwner(),
      },
      registerCommand: (command: SlashCommand | string, options?: PiCommandOptions) => {
        const cmd: SlashCommand = typeof command === "string"
          ? {
              name: command,
              description: options?.description ?? "",
              mode: options?.mode,
              immediate: options?.immediate,
              argumentHint: options?.argumentHint,
              run: async (args) => {
                const value = await options?.handler(args, this.ctx());
                return typeof value === "string" ? value : null;
              },
            }
          : command;
        const catalogCollision = this.bindings.commandCatalog?.().some(existing => existing.name === cmd.name
          && !(extId?.startsWith("plugin:") && existing.source === "plugin" && cmd.name.startsWith(extId.slice(7) + ":")));
        if (this.commands.has(cmd.name) && !slot.commands.has(cmd.name) || catalogCollision) throw new Error("Comando già registrato: " + cmd.name);
        this.commands.set(cmd.name, { ...cmd, name: cmd.name, description: cmd.description, argumentHint: cmd.argumentHint, mode: cmd.mode,
          run: (args, api) => cmd.run(args, api), ...(cmd.prepare ? { prepare: (args: string, api: ExtensionApi) => cmd.prepare!(args, api) } : {}),
          sourcePlugin: extId?.replace(/^plugin:/, "") }); this.commandRevision++;
        slot.commands.add(cmd.name);
      },
      registerShortcut: (shortcut: ShortcutDef | string, options?: PiShortcutOptions) => {
        const s: ShortcutDef = typeof shortcut === "string"
          ? {
              key: shortcut,
              description: options?.description ?? "",
              run: (ctx) => options?.handler(ctx),
            }
          : shortcut;
        this.shortcuts.set(s.key, s);
        slot.shortcuts.add(s.key);
      },
      registerFlag: (flag: FlagDef | string, options?: PiFlagOptions) => {
        const piName = typeof flag === "string" ? flag : null;
        if (piName && options?.default !== undefined) this.piFlagValues.set(piName, options.default);
        const f: FlagDef = typeof flag === "string"
          ? {
              name: flag.startsWith("--") ? flag : `--${flag}`,
              description: options?.description ?? "",
              hasValue: options?.type === "string",
              run: (value) => {
                this.piFlagValues.set(flag, options?.type === "string" ? value ?? "" : true);
              },
            }
          : flag;
        this.flags.set(f.name, f);
        slot.flags.add(f.name);
      },
      getFlag: (name) => this.piFlagValues.get(name),
      getAllTools: () => this.tools.names().flatMap((name) => {
        const tool = this.tools.get(name);
        return tool ? [{
          name: tool.name,
          description: tool.description,
          parameters: tool.schema,
          sourceInfo: {
            path: slot.tools.has(name) ? `<extension:${extId ?? "runtime"}>` : `<builtin:${name}>`,
            source: slot.tools.has(name) ? "extension" as const : "builtin" as const,
            scope: "temporary" as const,
            origin: "top-level" as const,
          },
        }] : [];
      }),
      getActiveTools: () => this.tools.activeNames(),
      setActiveTools: (names) => this.tools.setActive(names),
      exec: (command, args, options) => execForExtension(command, args, options),
      events: {
        on: (name, handler) => {
          const handlers = this.sharedEvents.get(name) ?? new Set();
          handlers.add(handler);
          this.sharedEvents.set(name, handlers);
        },
        off: (name, handler) => this.sharedEvents.get(name)?.delete(handler),
        emit: (name, data) => {
          for (const handler of this.sharedEvents.get(name) ?? []) handler(data);
        },
      },
      registerProvider: (name, config) => {
        this.bindings.registerProvider?.(name, config);
        this.providerDefinitions.set(name, config);
        slot.providers.add(name);
      },
      unregisterProvider: (name) => { this.providerDefinitions.delete(name); this.bindings.unregisterProvider?.(name); },
      registerMessageRenderer: (type, renderer) => {
        this.renderers.set(type, renderer);
        slot.renderers.add(type);
      },
      onSystemPrompt: (fn) => {
        this.systemHooks.push(fn);
        slot.systemHooks.push(fn);
      },
      on: <E extends EventName>(event: E, handler: EventHandler<E>) => {
        const list = this.handlers.get(event) ?? [];
        list.push(handler as EventHandler<EventName>);
        this.handlers.set(event, list);
        slot.handlers.push({ event, handler: handler as EventHandler<EventName> });
      },
      sendMessage: (message, opts) => {
        const content = typeof message === "string" ? message : contentText(message.content);
        const display = typeof message === "string" ? opts?.display ?? true : message.display ?? opts?.display ?? true;
        this.pendingMessages.push({ content, display });
      },
      sendUserMessage: (content) => this.pendingUserMessages.push(contentText(content)),
      appendEntry: (type, data) => this.bindings.appendEntry?.(type, data),
      setSessionName: (name) => this.bindings.setSessionName?.(name),
      setLabel: (entryId, label) => this.bindings.setLabel?.(entryId, label),
      log: (msg: string) => this.record(msg),
      reloadExtensions: () => this.reload(),
      getSettings: () => (extId ? this.settingsFor(extId).options(extId) : {}),
      setSetting: (key, value) => {
        if (extId) this.settingsFor(extId).setOption(extId, key, value);
      },
    };
  }

  publicApi(): ExtensionApi {
    return this.api();
  }

  async runFlag(name: string, value: string | undefined): Promise<{ ok: boolean; reason?: string; unknown?: boolean }> {
    const flag = this.flags.get(name);
    if (!flag) return { ok: false, unknown: true, reason: `flag sconosciuto: ${name}` };
    if (flag.hasValue && value === undefined) {
      return { ok: false, reason: `${name} richiede un valore nella forma ${name}=valore` };
    }
    if (!flag.hasValue && value !== undefined) {
      return { ok: false, reason: `${name} non accetta un valore` };
    }
    await flag.run(value, this.ctx());
    return { ok: true };
  }

  hasHandlers(event: EventName): boolean {
    return (this.handlers.get(event)?.length ?? 0) > 0 || (["session_start", "session_initialize"].includes(event) && this.tools.middleware.has("session.start"))
      || event === "session_shutdown" && this.tools.middleware.has("session.end") || event === "mod_turn" && (this.tools.middleware.has("turn.start") || this.tools.middleware.has("turn.complete"));
  }

  async emit<E extends EventName>(event: E, payload: ExtensionEvents[E]): Promise<EventOutcome[]> {
    const list = this.handlers.get(event);
    const ctx = this.ctx();
    const outcomes: EventOutcome[] = [];
    for (const handler of list ?? []) {
      try {
        const out = await handler(payload, ctx);
        if (out) outcomes.push(out);
      } catch (err) {
        const message = `handler ${event} errore: ${(err as Error).message}`;
        this.record(message);
        if (this.bindings.ui) this.bindings.ui.notify(`[ext] ${message}`, "error");
        else if (process.env["TALOS_EXTENSION_LOG"] !== "1") process.stderr.write(`[ext] ${message}\n`);
      }
    }
    await modLifecycle(this.tools.middleware, event, payload, ctx);
    return outcomes;
  }

  applySystem(base: string): string {
    const withAppends = this.systemAppends.length ? `${base}\n\n${this.systemAppends.join("\n\n")}` : base;
    return this.systemHooks.reduce((acc, fn) => fn(acc), withAppends);
  }

  async setBundle(id: string, extension: Extension | null): Promise<void> {
    this.unloadOne(id);
    if (!extension) { this.bundles.delete(id); return; }
    this.bundles.set(id, extension);
    const previous = this.currentExt; this.currentExt = id;
    try { await extension(this.api()); }
    catch (error) { this.unloadOne(id); this.bundles.delete(id); throw error; }
    finally { this.currentExt = previous; }
  }

  async loadModule(spec: string, cacheBust = false): Promise<void> {
    const path = resolve(this.cwd, spec);
    if (cacheBust) {
      await loadNativeExtensionEntry(dirname(path), path, this.api(), new AbortController().signal, true);
      return;
    }
    const url = pathToFileURL(path).href;
    const mod = (await import(url)) as { default?: Extension };
    if (typeof mod.default !== "function") throw new Error("L’estensione deve esportare una funzione default");
    await mod.default(this.api());
  }

  async loadDir(_cacheBust = false, includeProject = this.projectExtensionsAllowed): Promise<void> {
    this.projectExtensionsAllowed = includeProject;
    this.knownFiles = []; this.extensionFiles.clear(); this.extensionErrors.clear();
    if (safeMode(this.extensionEnv)) return;
    const localDir = this.extensionDirectory("project");
    const local = includeProject && existsSync(localDir) ? readdirSync(localDir).filter(name => /\.(ts|js|mjs)$/.test(name)) : [];
    if (this.extensionEnv && this.extensionEnv["TALOS_NO_GLOBAL_CONFIG"] !== "1") {
      const globalDir = this.extensionDirectory("user");
      if (existsSync(globalDir)) for (const name of readdirSync(globalDir).filter(name => /\.(ts|js|mjs)$/.test(name)).sort()) await this.reloadFile(name, "user");
    }
    for (const name of local.sort()) await this.reloadFile(name, "project");
  }

  private unloadOne(id: string): void {
    const s = this.perExt.get(id);
    if (!s) return;
    for (const cleanup of s.cleanups) cleanup();
    for (const name of s.tools) this.tools.remove(name);
    for (const name of s.commands) this.commands.delete(name);
    this.commandRevision++;
    for (const key of s.shortcuts) this.shortcuts.delete(key);
    for (const name of s.flags) this.flags.delete(name);
    for (const type of s.renderers) this.renderers.delete(type);
    for (const name of s.providers) { this.providerDefinitions.delete(name); this.bindings.unregisterProvider?.(name); }
    const toDrop = new Set(s.handlers.map((h) => h.handler));
    for (const [event, list] of this.handlers) {
      const kept = list.filter((h) => !toDrop.has(h));
      if (kept.length) this.handlers.set(event, kept);
      else this.handlers.delete(event);
    }
    const dropHooks = new Set(s.systemHooks);
    let i = this.systemHooks.length;
    while (i--) if (dropHooks.has(this.systemHooks[i]!)) this.systemHooks.splice(i, 1);
    this.perExt.delete(id);
  }

  private unloadAll(): void {
    for (const id of [...this.perExt.keys()]) this.unloadOne(id);
  }

  private allTools(): string[] {
    const out = new Set<string>();
    for (const s of this.perExt.values()) for (const t of s.tools) out.add(t);
    return [...out].sort();
  }

  async reload(): Promise<{ before: string[]; after: string[]; added: string[]; removed: string[] }> {
    const before = this.allTools();
    this.unloadAll();
    this.settings = ExtensionSettingsStore.open(this.cwd);
    await this.loadDir(true);
    for (const [id, extension] of [...this.bundles]) if (this.settings.isEnabled(id)) await this.setBundle(id, extension);
    for (const source of [...this.skillSources.values()]) {
      if (existsSync(source.path)) await this.startSkillExtension(source);
      else this.skillSources.delete(source.id);
    }
    const after = this.allTools();
    const beforeSet = new Set(before);
    const afterSet = new Set(after);
    return {
      before,
      after,
      added: after.filter((t) => !beforeSet.has(t)),
      removed: before.filter((t) => !afterSet.has(t)),
    };
  }


  inventory(): ExtensionInfo[] {
    const ids = new Set<string>([...this.knownFiles, ...this.perExt.keys(), ...this.skillSources.keys()]);
    const out: ExtensionInfo[] = [];
    for (const id of [...ids].sort()) {
      const s = this.perExt.get(id);
      out.push({
        id,
        enabled: this.settingsFor(id).isEnabled(id),
        ...this.extensionFiles.get(id),
        ...(this.skillSources.has(id) ? { path: this.skillSources.get(id)!.path, scope: this.skillSources.get(id)!.scope } : {}),
        ...(this.extensionErrors.has(id) ? {error: this.extensionErrors.get(id)} : {}),
        loaded: Boolean(s),
        tools: s ? [...s.tools].sort() : [],
        commands: s ? [...s.commands].sort() : [],
        shortcuts: s ? [...s.shortcuts].sort() : [],
        flags: s ? [...s.flags].sort() : [],
        renderers: s ? [...s.renderers].sort() : [],
        providers: s ? [...s.providers].sort() : [],
        events: s ? [...new Set(s.handlers.map((h) => h.event))].sort() : [],
        systemHooks: s ? s.systemHooks.length : 0,
        options: this.settingsFor(id).options(id),
      });
    }
    return out;
  }

  async setEnabled(id: string, enabled: boolean): Promise<{ ok: boolean; reason?: string }> {
    if (id.startsWith("plugin:")) return { ok: false, reason: "Gestisci i pacchetti plugin da /plugins (attivazione, opzioni e MCP)." };
    if (id.startsWith("hook:")) return { ok: false, reason: "Gestisci gli hook da /hook (attivazione e configurazione)." };
    if (!this.knownFiles.includes(id) && !this.perExt.has(id) && !this.skillSources.has(id)) {
      return { ok: false, reason: `estensione '${id}' non trovata` };
    }
    this.settingsFor(id).setEnabled(id, enabled);
    await this.reload();
    return { ok: true };
  }

  async setOption(id: string, key: string, value: unknown): Promise<{ ok: boolean; reason?: string }> {
    if (id.startsWith("plugin:")) return { ok: false, reason: "Configura le opzioni del pacchetto da /plugins." };
    if (id.startsWith("hook:")) return { ok: false, reason: "Configura gli hook da /hook." };
    if (!this.knownFiles.includes(id) && !this.perExt.has(id) && !this.skillSources.has(id)) {
      return { ok: false, reason: `estensione '${id}' non trovata` };
    }
    this.settingsFor(id).setOption(id, key, value);
    await this.reload();
    return { ok: true };
  }

  toolOwner(name: string): string | undefined {
    for (const [id, registrations] of this.perExt) if (registrations.tools.has(name)) return id;
    return undefined;
  }

  resolveId(input: string): string | null {
    const ids = new Set<string>([...this.knownFiles, ...this.perExt.keys(), ...this.skillSources.keys()]);
    if (ids.has(input)) return input;
    const matches = [...ids].filter(id => basename(id.replace(/^user:/, "")).replace(/\.(ts|js|mjs)$/, "") === input);
    if (matches.length === 1) return matches[0]!;
    return null;
  }
}
