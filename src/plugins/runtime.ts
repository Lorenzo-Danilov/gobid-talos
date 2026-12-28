import { modTierOf } from "./plugin-policy.js";
import { companyKindOnly, companyPluginFolders, type CompanyKind } from "../core/managed-policy.js";
import {raisePluginRegister} from "./plugin-register.js";
import { permittedHooks } from "../core/managed-policy.js";
import {pluginPolicy} from "./plugin-policy.js";
import {loadNativePluginEntry} from "./native-entry.js";
import {settleModEngines} from "./mod-engine.js";
import { ModStateRegistry } from "./mod-state.js";
import { cloneRuntimeEnvironment, runtimeEnvironmentView } from "../core/runtime-environment.js";
import { registerPluginConfiguration } from "./configuration.js";
import { retainPluginVersions } from "./version-lifecycle.js";
import { talosConfigDir } from "../core/env-paths.js";
import { pluginScopeFiles } from "./scopes.js";
import { rememberPluginProject } from "./scopes.js";
import { parseWorkflow } from "../core/workflows.js";
import { monitors } from "../core/monitors.js";
import type { ToolContext } from "../core/types.js";
import { installedSourcePermitted } from "./marketplaces.js";
import { loadPluginMods } from "./mods.js";
import { installedPluginRoot } from "./store.js";
import { PluginLsp, lspTool } from "./lsp.js";
import { diagnosticsAfterEdit } from "./lsp-diagnostics.js";
import { parseFrontmatterDocument } from "../core/frontmatter.js";
import { resolvePluginDependencies } from "./dependencies.js";
import { parseAgentFile } from "../core/agent-types.js";
import { basename, join, delimiter } from "node:path";
import { mkdirSync, readFileSync } from "node:fs";
import type { ExtensionHost } from "../extensions/loader.js";
import type { Extension } from "../extensions/types.js";
import { discoverSkills, skillFromFile, renderSkillInvocation, type Skill } from "../skills/skills.js";
import { McpRuntime } from "../mcp/runtime.js";
import type { McpConnectionConfig } from "../mcp/config.js";
import type { ToolRegistry } from "../tools/registry.js";
import { migratePluginConfigSecrets, installedPlugins, updatePlugin, type InstalledPlugin } from "./store.js";
import { inspectPlugin, type PluginDescriptor } from "./manifest.js";
import { pluginsRoot } from "./paths.js";
import { expandPluginValue, promptPluginOptions } from "./hooks.js";
import { bindCommandHook, type HookRun } from "../hooks/bind.js";
import { recordOrEmpty } from "../core/values.js";
import { pluginEngineError } from "./plugin-engines.js";
import { TALOS_VERSION } from "../core/version.js";

export class PluginRuntime {
  toolNames(name: string): readonly string[] { return this.host.inventory().find(extension => extension.id === `plugin:${name}`)?.tools ?? []; }
  private readonly modState = new ModStateRegistry();
  subscribeModState(session: string, listener: () => void, signal: AbortSignal): () => void {
    return this.modState.subscribeSession(session, listener, signal);
  }
  private releaseVersions: (() => void) | undefined;
  retainVersions(): () => void { return retainPluginVersions(this.env, this.loaded.map(entry => entry.plugin.root)); }
  readonly errors = new Map<string, string>();
  generation = 0;
  watchPaths(): {roots: string[]; files: string[]} {
    const dirs = pluginPolicy(this.env, this.cwd).dirs;
    if (this.env["TALOS_NO_GLOBAL_CONFIG"] === "1") return {roots: [...dirs], files: []};
    const files = [join(talosConfigDir(this.env), "plugins.json")];
    if (this.env["TALOS_PLUGIN_PROJECT_TRUSTED"] === "1") {
      const scoped = pluginScopeFiles(this.env); files.push(scoped.project, scoped.local);
    }
    return {files, roots: [...new Set([...installedPlugins(this.env).filter(record => record.enabled).map(record => installedPluginRoot(this.env, record.name)), ...dirs])]};
  }
  private readonly monitorIds = new Map<string, { id: string; sessionId: string; plugin: string }>();
  private readonly monitorStarts = new Map<string, Promise<void>>();
  async startMonitors(ctx: ToolContext, skill?: string): Promise<void> {
    if (!ctx.sessionId) return;
    for (const { plugin } of this.loaded) for (const monitor of plugin.monitors ?? []) {
      if (monitor.when !== "always" && monitor.when !== "on-skill-invoke:" + skill?.replace(plugin.name + ":", "")) continue;
      const key = ctx.sessionId + ":" + plugin.name + ":" + monitor.name;
      if (this.monitorStarts.has(key)) { await this.monitorStarts.get(key); continue; }
      const pending = (async () => {
        const data = join(pluginsRoot(this.env), ".data", plugin.name);
        const command = expandPluginValue(monitor.command, plugin.root, data, {}).replace(/\$\{CLAUDE_PROJECT_DIR\}/g, ctx.cwd).replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_, key: string) => { const value = this.env[key]; if (value === undefined) throw new Error("Variabile monitor mancante: " + key); return value; });
        const env = Object.fromEntries(Object.entries(this.environment()).filter(([key]) => !key.startsWith("CLAUDE_PLUGIN_OPTION_")));
        const state = await monitors.start({ command, timeout_seconds: 1800 }, { ...ctx, env }, { sessionLifetime: true });
        this.monitorIds.set(key, { id: state.id, sessionId: state.sessionId, plugin: plugin.name });
      })().catch(error => { this.errors.set(`monitor:${plugin.name}:${monitor.name}`, String(error)); });
      this.monitorStarts.set(key, pending); await pending;
    }
  }
  private readonly languageServers = new Set<PluginLsp>();
  private hookAbort = new AbortController();
  private readonly ids = new Set<string>();
  private loaded: { record: InstalledPlugin; plugin: PluginDescriptor; skills: readonly Skill[] }[] = [];
  private readonly hookRuns = new Map<string, HookRun>();
  private servers: Record<string, McpConnectionConfig> = {};
  readonly mcp: McpRuntime;
  constructor(private readonly host: ExtensionHost, private readonly tools: ToolRegistry, private readonly env: NodeJS.ProcessEnv, private readonly cwd: string, private readonly context: () => Record<string, unknown> = () => ({}),
    private readonly evaluate?: import("../hooks/bind.js").HookBindingOptions["evaluate"], private readonly onSessionStart?: import("../hooks/bind.js").HookBindingOptions["onSessionStart"]) {
    this.mcp = new McpRuntime(tools, env, cwd, () => this.servers);
  }
  skills(): readonly Skill[] { return this.loaded.flatMap(item => item.skills); }
  loadedNames(): readonly string[] { return this.loaded.map(item => item.record.name); }
  environment(): NodeJS.ProcessEnv {
    const directories = this.loaded.flatMap(entry => entry.plugin.bin ? [entry.plugin.bin] : []);
    const path = [this.env["PATH"] ?? this.env["Path"] ?? "", ...directories].filter(Boolean).join(delimiter);
    return directories.length ? cloneRuntimeEnvironment(this.env, { PATH: path, ...(process.platform === "win32" ? { Path: path } : {}) }) : this.env;
  }
  defaultAgent(): import("../core/agent-types.js").AgentType | undefined {
    for (const { record, plugin } of [...this.loaded].reverse()) {
      const wanted = record.options["agent"] ?? plugin.settings?.["agent"];
      if (typeof wanted !== "string" || !wanted) continue;
      for (const file of plugin.agents) {
        const agent = parseAgentFile(readFileSync(file, "utf8"), basename(file, ".md"), "user", true);
        if (!agent || ![agent.name, `${plugin.name}:${agent.name}`].includes(wanted)) continue;
        const options = { ...Object.fromEntries(Object.entries(plugin.userConfig).flatMap(([key, raw]) => recordOrEmpty(raw)["default"] === undefined ? [] : [[key, String(recordOrEmpty(raw)["default"])]])), ...record.options };
        return { ...agent, instructions: agent.instructions ? expandPluginValue(agent.instructions, plugin.root,
          join(pluginsRoot(this.env), ".data", plugin.name), promptPluginOptions(plugin.userConfig, options)) : undefined };
      }
      throw new Error(`Agente predefinito del plugin non trovato: ${wanted}`);
    }
    return;
  }
  hooks() {
    return installedPlugins(this.env).flatMap(record => {
      try {
        const loaded = this.loaded.find(item => item.record.name === record.name), plugin = loaded?.plugin ?? inspectPlugin(installedPluginRoot(this.env, record.name));
        return plugin.hooks.map((hook, index) => { const key = `plugin:${record.name}:${index}`; return {
          key, plugin: record.name, name: `${record.name} · ${index + 1}`, hook, active: !!loaded && permittedHooks(this.env, plugin.hooks).length > 0,
          lastRun: this.hookRuns.get(key),
        }; });
      } catch { return []; }
    });
  }
  hookBindings(): readonly import("../hooks/scoped.js").ScopedHook[] {
    return this.loaded.flatMap(({ record, plugin }) => permittedHooks(this.env, plugin.hooks).map(hook => ({ hook, options: {
      root: plugin.root, data: join(pluginsRoot(this.env), ".data", plugin.name), cwd: this.cwd, env: this.environment(),
      options: { ...Object.fromEntries(Object.entries(plugin.userConfig).flatMap(([key, raw]) => recordOrEmpty(raw)["default"] === undefined ? [] : [[key, String(recordOrEmpty(raw)["default"])]])), ...record.options }, signal: this.hookAbort.signal, context: this.context, evaluate: this.evaluate,
    } })));
  }
  private reloadTail:Promise<void>=Promise.resolve();
  private closed=false;
  private mcpConnecting: Promise<void> = Promise.resolve();
  mcpSettled(): Promise<void> { return this.mcpConnecting; }
  reload(signal?:AbortSignal,options:{readonly mcp?:"wait"|"background"}={}):Promise<void>{
    if(this.closed)return Promise.reject(new Error('Runtime plugin chiuso'));
    const operation=this.reloadTail.then(()=>{
      signal?.throwIfAborted();if(this.closed)throw new Error('Runtime plugin chiuso');
      return this.reloadOnce(signal,options.mcp??"wait");
    });
    this.reloadTail=operation.catch(()=>{});return operation;
  }
  private async reloadOnce(signal: AbortSignal | undefined, mcpMode: "wait" | "background"): Promise<void> {
    const policy=pluginPolicy(this.env,this.cwd);
    rememberPluginProject(this.env);
    this.hookAbort.abort(); this.hookAbort = new AbortController();
    for (const client of this.languageServers) client.close(); this.languageServers.clear();
    this.mcp.close(); this.mcp.errors.clear(); this.servers = {}; this.errors.clear();
    for (const id of this.ids) await this.host.setBundle(id, null);
    this.ids.clear(); this.loaded = []; this.releaseVersions?.(); this.releaseVersions = undefined;
    migratePluginConfigSecrets(this.env);
    const dirRoots = new Map<string, string>();
    for (const dir of policy.dirs) {
      try { const found = inspectPlugin(dir); if (!dirRoots.has(found.name)) dirRoots.set(found.name, dir); }
      catch (error) { this.errors.set(dir, (error as Error).message); }
    }
    const installed = installedPlugins(this.env).filter(record => !dirRoots.has(record.name));
    const sessionRecords = [...dirRoots.keys()].map(name => ({ name, enabled: true, source: "dir:" + dirRoots.get(name), installedAt: 0, options: {} }));
    const withConfigs = [...installed, ...sessionRecords].map(record => policy.configs.has(record.name) ? { ...record, options: { ...policy.configs.get(record.name), ...record.options } } : record);
    const resolved = resolvePluginDependencies(withConfigs, name => inspectPlugin(dirRoots.get(name) ?? installedPluginRoot(this.env, name)));
    for (const [name, reason] of resolved.errors) this.errors.set(name, reason);
    this.releaseVersions = retainPluginVersions(this.env, resolved.ordered.filter(entry => !dirRoots.has(entry.record.name)).map(entry => entry.plugin.root));
    const companyFolders = companyPluginFolders(this.env), fromCompany = (name: string): boolean => companyFolders.includes(dirRoots.get(name) ?? "");
    const modTiers = new Map(resolved.ordered.map(({ record, plugin }) => [plugin.name, modTierOf(policy, plugin.name, record.source, fromCompany(record.name))] as const));
    const modCohort=resolved.ordered.filter(entry=>entry.plugin.modules?.length).map(entry=>entry.plugin.name)
      .sort((a,b)=>(modTiers.get(a)==='prepend'?0:modTiers.get(a)==='append'?2:1)-(modTiers.get(b)==='prepend'?0:modTiers.get(b)==='append'?2:1));
    const only = (kind: CompanyKind): boolean => companyKindOnly(this.env, kind);
    for (const { record, plugin: found } of resolved.ordered) {
      const plugin = fromCompany(record.name) ? found : { ...found, ...(only("skills") ? { skills: [], commands: [] } : {}), ...(only("agents") ? { agents: [] } : {}), ...(only("mcp") ? { mcp: {} } : {}) };
      if(this.closed)throw new Error("Runtime plugin chiuso");
      if (signal?.aborted) break;
      try {
        const tier = modTiers.get(plugin.name) ?? "user";
        if (!fromCompany(record.name) && only("plugins")) { this.errors.set(plugin.name, "Le regole aziendali permettono solo i plugin forniti dall'azienda"); continue; }
        if (policy.safeMode && !fromCompany(record.name) && !(policy.companyPlugins.has(plugin.name) && modTiers.get(plugin.name) !== "user")) { this.errors.set(plugin.name, "Spento da --safe-mode"); continue; }
        if (!dirRoots.has(record.name) && !installedSourcePermitted(this.env, record.source)) throw new Error(`Le regole aziendali non permettono plugin da ${record.source}`);
        const engineError = pluginEngineError(plugin.engines, TALOS_VERSION);
        if (engineError) throw new Error(engineError);
        const unavailable = (plugin.dependencies ?? []).find(dependency => !dependency.optional && !this.loaded.some(entry => entry.record.name === dependency.name));
        if (unavailable) throw new Error(`Dipendenza non attiva: ${unavailable.name}`);
        if (!plugin.skills.length && !plugin.commands.length && !plugin.agents.length && !plugin.hooks.length && !Object.keys(plugin.mcp).length && !plugin.entry && !Object.keys(plugin.lsp ?? {}).length && !plugin.outputStyles?.length && !plugin.modules?.length && !plugin.workflows?.length && !plugin.monitors?.length) throw new Error("Il pacchetto non contiene componenti attivabili in Talos. Consulta l’anteprima compatibilità.");
        const defaultAgent = record.options["agent"] ?? plugin.settings?.["agent"];
        if (defaultAgent && !plugin.agents.some(file => {
          const agent = parseAgentFile(readFileSync(file, "utf8"), basename(file, ".md"), "user", true);
          return agent && [agent.name, `${plugin.name}:${agent.name}`].includes(String(defaultAgent));
        })) throw new Error(`Agente predefinito del plugin non trovato: ${String(defaultAgent)}`);
        const data = join(pluginsRoot(this.env), ".data", plugin.name); mkdirSync(data, { recursive: true, mode: 0o700 });
        const options = { ...Object.fromEntries(Object.entries(plugin.userConfig).flatMap(([key, raw]) => recordOrEmpty(raw)["default"] === undefined ? [] : [[key, String(recordOrEmpty(raw)["default"])]])),
          ...Object.fromEntries(Object.entries(record.options).filter(([key]) => Object.hasOwn(plugin.userConfig, key) || !policy.configs.get(plugin.name)?.[key])) };
        for (const [key, raw] of Object.entries(plugin.userConfig)) if (recordOrEmpty(raw)["required"] === true && !options[key]) throw new Error(`Opzione obbligatoria da configurare: ${key}`);
        const expand = (text: string) => expandPluginValue(text, plugin.root, data, options);
        const safeOptions = promptPluginOptions(plugin.userConfig, options);
        const expandContent = (text: string) => expandPluginValue(text, plugin.root, data, safeOptions);
        const pluginContext = { pluginName: plugin.name, root: plugin.root, data, options };
        const fileSkills = this.env["TALOS_NO_SKILLS"] === "1" ? [] : plugin.skills.flatMap(path => discoverSkills(this.cwd, { disabled: true, extraPaths: [path] }))
          .map(skill => ({ ...skill, name: `${plugin.name}:${skill.name}`, body: expandContent(skill.body), pluginContext }));
        const commandSkills = plugin.commands.map(template => {
          const parsed = skillFromFile(template.path, template.name, template.description);
          return { ...(parsed ?? { name: template.name, description: template.description, allowedTools: null, disableModelInvocation: false, body: template.body, path: template.path }),
            name: `${plugin.name}:${template.name}`, body: expandContent(parsed?.body ?? template.body), pluginContext };
        });
        const skills = [...new Map([...commandSkills, ...fileSkills].map(skill => [skill.name, skill])).values()];
        const hookSignal = this.hookAbort.signal;
      const processEnv = plugin.bin ? runtimeEnvironmentView(this.env, { PATH: plugin.bin + delimiter + (this.env["PATH"] ?? this.env["Path"] ?? "") }) : this.env;
        const factory: Extension = async api => {
          await raisePluginRegister(api.middleware?.registry, plugin, modTiers.get(plugin.name) ?? "user", hookSignal);
          const names = new Set<string>();
          for (const skill of skills) if (skill.userInvocable !== false && !names.has(skill.name)) {
            names.add(skill.name);
            api.registerCommand({ name: skill.name, description: skill.description,
              run: async args => renderSkillInvocation(skill, args),
              prepare: async args => ({ input: renderSkillInvocation(skill, args), skill: { definition: skill, args, origin: "user" } }),
            });
          }
          for (const [name, raw] of Object.entries(plugin.lsp ?? {})) {
            const config = recordOrEmpty(raw), map = (value: unknown) => Object.fromEntries(Object.entries(recordOrEmpty(value)).map(([key, value]) => [key, expand(String(value))]));
            const expanded = { ...config, command: expand(String(config["command"] ?? "")),
              ...(Array.isArray(config["args"]) ? { args: config["args"].map(value => expand(String(value))) } : {}),
              env: { ...map(config["env"]), CLAUDE_PLUGIN_ROOT: plugin.root, CLAUDE_PLUGIN_DATA: data } };
            const client = new PluginLsp(expanded, this.cwd, processEnv); this.languageServers.add(client);
            api.registerTool(lspTool(plugin.name, name, client, expanded, hookSignal));
            if (config["diagnostics"] !== false) api.on("tool_result", diagnosticsAfterEdit(`${plugin.name}/${name}`, client, expanded, this.cwd, hookSignal));
          }
          const styles = (plugin.outputStyles ?? []).map(path => ({ name: basename(path, ".md"), ...parseFrontmatterDocument(readFileSync(path, "utf8")) }));
          const selectedStyle = options["outputStyle"] ?? plugin.settings?.["outputStyle"];
          if (selectedStyle && selectedStyle !== "default") {
            const style = styles.find(style => style.name === selectedStyle || style.fields["name"] === selectedStyle);
            if (!style) throw new Error(`Stile non trovato: ${String(selectedStyle)}`);
            api.on("before_agent_start", () => ({ systemAppend: `[OUTPUT_STYLE: ${plugin.name}/${style.name}]\n${expandContent(style.body)}` }));
          }
          for (const file of plugin.agents) {
            const agent = parseAgentFile(readFileSync(file, "utf8"), basename(file, ".md"), "user", true);
            if (!agent) continue;
            const name = `${plugin.name}:agent-${agent.name}`;
            api.registerCommand({ name, description: `Delega all’agente ${plugin.name}:${agent.name}`, run: async args =>
              `Usa il tool agent con subagent_type ${JSON.stringify(`${plugin.name}:${agent.name}`)} per questo incarico:\n${args}` });
          }
          for (const file of plugin.workflows ?? []) {
            const workflow = parseWorkflow(readFileSync(file, "utf8"), file), name = `${plugin.name}:${workflow.name}`;
            api.registerCommand({ name, description: workflow.description, run: async args => `Usa il tool workflow action=run name=${JSON.stringify(name)} args=${JSON.stringify(args)}. Attendi la notifica del risultato se gira in background.` });
          }
          for (const [index, hook] of permittedHooks(this.env, plugin.hooks).entries()) bindCommandHook(api, hook, { source: `plugin:${plugin.name}`, root: plugin.root, data, cwd: this.cwd, env: processEnv,
            options, signal: hookSignal, context: this.context, evaluate: this.evaluate, onSessionStart: this.onSessionStart, onRun: run => this.hookRuns.set(`plugin:${plugin.name}:${index}`, run) });
          registerPluginConfiguration(api, plugin.name, plugin.userConfig, options,
            next => updatePlugin(this.env, plugin.name, { options: next }));
          if (plugin.modules?.length && !(policy.managedOnly && tier === "user")) await loadPluginMods(plugin, api, options, data, this.context, hookSignal, this.modState, tier, modCohort);
          if (plugin.entry) {
            await loadNativePluginEntry(plugin,{ ...api, getSettings: () => ({ ...api.getSettings(), ...options }), setSetting: (key, value) => {
              const text = typeof value === "string" ? value : JSON.stringify(value);
              if (text === undefined) delete options[key]; else options[key] = text;
              updatePlugin(this.env, plugin.name, { options: { ...options } });
            } },hookSignal);
          }
        };
        const id = `plugin:${plugin.name}`;
        await this.host.setBundle(id, factory);
        if(this.closed){await this.host.setBundle(id,null);throw new Error('Runtime plugin chiuso');}
        this.ids.add(id);
        for (const [name, config] of Object.entries(plugin.mcp)) {
          const map = (values: Readonly<Record<string, string>> | undefined) => values ? Object.fromEntries(Object.entries(values).map(([key, value]) => [key, expand(value)])) : undefined;
          this.servers[`plugin.${plugin.name}.${name}`] = { ...config,
            env: { ...map(config.env), CLAUDE_PLUGIN_ROOT: plugin.root, PLUGIN_ROOT: plugin.root, PLUGIN_DATA: data, CLAUDE_PLUGIN_DATA: data, PATH: processEnv["PATH"] ?? "" },
            ...(config.oauth ? { oauth: { ...config.oauth, ...(config.oauth.clientId ? { clientId: expand(config.oauth.clientId) } : {}),
              ...(config.oauth.authServerMetadataUrl ? { authServerMetadataUrl: expand(config.oauth.authServerMetadataUrl) } : {}), ...(config.oauth.scopes ? { scopes: expand(config.oauth.scopes) } : {}),
              ...(config.oauth.clientMetadataUrl ? { clientMetadataUrl: expand(config.oauth.clientMetadataUrl) } : {}) } } : {}),
            ...(config.authCommand ? { authCommand: { command: expand(config.authCommand.command), args: config.authCommand.args?.map(expand) } } : {}),
            ...(config.command ? { command: expand(config.command), args: config.args?.map(expand), cwd: config.cwd ? expand(config.cwd) : plugin.root } : {}),
            ...(config.url ? { url: expand(config.url), headers: map(config.headers), env: { ...map(config.env), CLAUDE_PLUGIN_ROOT: plugin.root, PLUGIN_ROOT: plugin.root, PLUGIN_DATA: data, CLAUDE_PLUGIN_DATA: data, PATH: processEnv["PATH"] ?? "" }, cwd: plugin.root,
              ...(config.headersHelper ? { headersHelper: config.headersHelper } : {}) } : {}) };
        }
        this.loaded.push({ record, plugin, skills });
      } catch (error) {
        await this.host.setBundle(`plugin:${record.name}`, null); this.ids.delete(`plugin:${record.name}`);
        for (const name of Object.keys(this.servers)) if (name.startsWith(`plugin.${record.name}.`)) delete this.servers[name];
        this.errors.set(record.name, (error as Error).message);
      }
    }
    for (const [key, monitor] of this.monitorIds) if (this.loaded.some(entry => entry.plugin.name === monitor.plugin)) { monitors.stop(monitor.id, monitor.sessionId); this.monitorIds.delete(key); this.monitorStarts.delete(key); }
    for(const [owner,error] of await settleModEngines(this.tools.middleware))this.errors.set("engine:"+owner,error);
    this.generation++;
    if(this.closed)throw new Error("Runtime plugin chiuso");
    const loaded = this.loaded;
    const connecting = this.mcp.reload(signal).then(() => {
      if (this.closed || this.loaded !== loaded) return;
      for (const [name, error] of this.mcp.errors) {
        this.errors.set(name, error);
        const owner = loaded.find(item => name.startsWith(`plugin.${item.plugin.name}.`));
        if (owner) this.errors.set(owner.plugin.name, `${name}: ${error}`);
      }
    });
    this.mcpConnecting = connecting.catch(() => {});
    if (mcpMode === "wait") await connecting;
  }
  close(): void {
    if(this.closed)return;this.closed=true;
    this.modState.close();
    for(const id of this.ids)void this.host.setBundle(id,null);
    this.ids.clear();this.loaded=[];this.servers={};
    this.releaseVersions?.(); this.releaseVersions = undefined;
    for (const client of this.languageServers) client.close(); this.languageServers.clear(); this.hookAbort.abort(); this.mcp.close(); }
}
