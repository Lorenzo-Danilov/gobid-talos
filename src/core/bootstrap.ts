import { withoutEnterpriseTokens } from "./enterprise-tokens.js";
import { switchedOn } from "./values.js";
import { automationEnvironment } from "./automation-flows.js";
import {registerBrowserTools} from "../tools/browser.js";
import { runBudget, type RunBudget } from "./run-budget.js";
import {PluginChangeWatcher} from "../plugins/watcher.js";
import {cliModelAccountStamp} from "../providers/cli-models.js";
import { sessionModelContext } from "./session-model-context.js";
import { kingdomLive } from "../gobidgroup/kingdom-live.js";
import { workflowJobs } from "./workflow-jobs.js";
import { SessionExecution } from "./session-execution.js";
import { attachCommandRuntime } from "./command-runtime.js";
import { resolvePromptCommand } from "../mcp/prompt-commands.js";
import { pluginScopeEnvironment } from "../plugins/scopes.js";
import { registerPluginEvalTools } from "../tools/plugin-evals.js";
import { registerModServices } from "../tools/mod-services.js";
import { registerWebSearch } from "../web-access/web-search-tool.js";
import { registerMediaTools } from "../media/register.js";
import { registerCoreConfiguration } from "./configuration-rows.js";
import { readPlainSettings } from "./settings-view.js";
import { registerWorkflowTools } from "../tools/workflows.js";
import { modelCompleter } from "../tools/command-workflow-tool.js";
import { registerSecurityTools } from "../tools/security.js";
import { registerAutomationTools } from "../tools/automation.js";
import { startScheduledPrompts } from "./scheduled-prompts.js";
import { scheduledWorkflowStarter } from "../tools/scheduled-workflows.js";
import { registerMarketplaceTools } from "../tools/marketplaces.js";
import { startMarketplaceUpdates } from "../plugins/update.js";
import { monitorTool } from "../tools/monitor.js";
import { monitors } from "./monitors.js";
import { terminalManager } from "./interactive-terminal.js";
import { evaluateHook } from "../hooks/evaluate.js";
import { trackSessionUsage } from "./session-usage.js";
import { lastSessionModel } from "./session-model-restore.js";
import { clientPresentationGuidance } from "./prompt-suggestion.js";
import { registerPluginTools } from "../tools/plugin-tools.js";
import { HookRuntime } from "../hooks/runtime.js";
import { managedHooks } from "../hooks/store.js";
import { SessionStartEffects } from "../hooks/session-start.js";
import { registerHookTools } from "../tools/hook-tools.js";
import { registerMcpTools } from "../tools/mcp-tools.js";
import { registerMcpEventsTool } from "../tools/mcp-events-tool.js";
import { registerSkillManagementTools } from "../tools/skill-management-tools.js";
import { registerSkillConvertTool } from "../tools/skill-convert-tool.js";
import { SkillPackages } from "../skills/skill-packages.js";
import { rememberSkillFolders } from "../skills/skill-folder.js";
import { authoringSystemBlock } from "../tools/family-guides.js";
import { PluginRuntime } from "../plugins/runtime.js";
import { buildConfig } from "./config.js";
import { McpRuntime } from "../mcp/runtime.js";
import { configuredMcpServers, type McpConnectionConfig } from "../mcp/config.js";
import { allowedToolNames, toolAllowed } from "./allowed-tools.js";
import { approvedProjectServers } from "../mcp/project-servers.js";
import type { PiConfig } from "./config.js";
import { Session, latestSessionId } from "./session.js";
import { sessionLogFile } from "./session-log.js";
import { prepareSessionStorage } from "./session-storage.js";
import { rememberProjectFolder } from "./project-folders.js";
import { migrateLegacySessionQuietly } from "./session-migration.js";
import { maintainSessionStorage, protectSessionStorage } from "./storage-retention.js";
import { applyStoredCredentials } from "./credentials.js";
import { ToolRegistry } from "../tools/registry.js";
import { builtinTools, resolveShell } from "../tools/builtin.js";
import { applyPatchTool } from "../tools/apply-patch.js";
import { forgetPausedModels } from "./model-fallback.js";
import { registerComputerUse } from "../tools/computer-use.js";
import { resolveTool } from "../tools/resolve.js";
import { executeTool } from "../tools/execute.js";
import { CLI_DIRECT_TOOL_NAMES, FILE_DISCOVERY_TOOL_NAMES, toolDescribeTool, toolListTool } from "../tools/discovery.js";
import { defaultRegistry, resolveStartupModel } from "../providers/registry.js";
import type { ProviderRegistry } from "../providers/registry.js";
import { ExtensionHost } from "../extensions/loader.js";
import { registerExtensionTools } from "../extensions/ext-tools.js";
import { OpenAICompatProvider } from "../providers/openai-compat.js";
import { forkForLaunch } from "./launch-fork.js";
import { offlineMode } from "./offline.js";
import { chosenMainAgent } from "./main-agent.js";
import { safeMode } from "./safe-mode.js";
import { discoverSkills, skillsSystemBlock, type Skill } from "../skills/skills.js";
import { askInheritedSkills } from "./inherited-skills.js";
import { parseDefaultTrust, resolveProjectTrust, writeTrustDecision } from "./trust.js";
import { resolvePackages, type PackageResources } from "../packages/packages.js";
import { contextWindowFor, estimateMessagesTokens, estimateToolDefinitionTokens } from "./compaction.js";
import type { AgentDeps } from "./agent.js";
import type { HostFilePolicy } from "./types.js";
import { resolveWorkspaceRoots, workspaceSystemBlock } from "./workspace-roots.js";
import { withSavedFolders } from "./saved-workspace-folders.js";
import { sessionTempDir, sweepSessionTemp } from "./session-temp.js";
import { join as pathJoin } from "node:path";
import { loadPermissionState } from "../hooks/permission-state.js";
import { preparationToolContext } from "../hooks/preparation-tools.js";
import { normalizeExecutionTarget, type ExecutionTarget } from "./execution-target.js";
import { WorkspaceSession } from "./workspace-sessions.js";
import { insideStrict } from "./path-inside.js";
import { bypassAccepts, guardPermissionMode } from "./permission-policy.js";
import { flowPermissionRules, ruleDecision } from "./permission-rules.js";
import { sessionSamplingModel } from "./sampling-model.js";
import { revertedConfig } from "./config-revert.js";
import { assertMinimumVersion, companyMcpServers, governedConfig, refusedModel } from "./managed-policy.js";
import { TALOS_VERSION } from "./version.js";
import { applyNetworkSettings } from "./network.js";
import { estimateTokens } from "./token-estimate.js";

export const STARTUP_MAINTENANCE_DELAY_MS = 5_000;

export interface Harness {
  readonly execution?: SessionExecution;
  readonly mcp?: McpRuntime;
  readonly plugins: PluginRuntime;
  readonly mcpStartup: Promise<void>;
  readonly hooks: HookRuntime;
  config: PiConfig;
  readonly env: NodeJS.ProcessEnv;
  readonly budget: RunBudget;
  readonly tools: ToolRegistry;
  readonly providers: ProviderRegistry;
  readonly host: ExtensionHost;
  readonly session: Session;
  readonly skills: readonly Skill[];
  reloadSkills(): readonly Skill[];
  readonly skillCommandsEnabled: boolean;
  readonly projectTrusted: boolean;
  readonly packages: PackageResources;
  readonly fsRoots: readonly string[];
  updateWorkspaceRoots(paths: readonly string[], confirm: AgentDeps["confirm"], signal: AbortSignal, source?: "slash_command" | "register_repo_root" | "permission_update"): Promise<readonly string[]>;
  openWorkspace(path: string, confirm: AgentDeps["confirm"], signal: AbortSignal, factory?: (options: Parameters<typeof bootstrap>[0]) => Promise<Harness>): Promise<Harness>;
  readonly filePolicy?: HostFilePolicy;
  readonly editor?: AgentDeps["editor"];
  readonly executionTarget: ExecutionTarget;
  readonly workspaceSession?: WorkspaceSession;
  adoptWorkspaceSession?(channel: WorkspaceSession): boolean;
  dispose?(): void;
  workSessionIds?(): readonly string[];
  deps(confirm: AgentDeps["confirm"]): AgentDeps;
  approveModel?(model: string): Promise<void>;
  setModel(model: string): void;
  reloadProviders(): void;
  refreshModels(options?:{signal?:AbortSignal;force?:boolean}):Promise<void>;
  loadSession(id: string): Session;
  newSession(): Session;
}

export function createToolRegistry(env: NodeJS.ProcessEnv): ToolRegistry {
  const deferTools = env["TALOS_DEFER_TOOLS"] !== "0";
  const excluded = (env["TALOS_EXCLUDE_TOOLS"] ?? "").split(",").map(name => name.trim()).filter(Boolean);
  if (switchedOn(env["TALOS_DISABLE_WEB_FETCH"]) && !excluded.includes("web_fetch")) excluded.push("web_fetch");
  const profile = env["TALOS_TOOL_PROFILE"]?.trim().toLowerCase();
  if (profile && profile !== "compact" && profile !== "standard") throw new Error("TALOS_TOOL_PROFILE must be compact or standard");
  const only = allowedToolNames(env), offered = (name: string): boolean => !excluded.includes(name) && (!only || toolAllowed(only, name));
  const compact = profile === "compact" || (!profile && deferTools && offered("resolve") && offered("execute"));
  if (compact && !(offered("resolve") && offered("execute"))) {
    throw new Error("The compact profile requires resolve and execute. Use TALOS_TOOL_PROFILE=standard for this exclusion.");
  }
  const directTools = new Set(CLI_DIRECT_TOOL_NAMES);
  if (excluded.includes("bash")) for (const name of FILE_DISCOVERY_TOOL_NAMES) directTools.add(name);
  const canRegister = only && ((name: string): boolean => toolAllowed(only, name));
  const tools = new ToolRegistry(compact ? { compact: true, ...(canRegister ? { canRegister } : {}) } : canRegister ? { canRegister, neverDefer: true } : deferTools ? { directTools } : undefined);
  for (const tool of [...builtinTools, applyPatchTool]) {
    tools.register(tool);
  }
  tools.register(toolListTool, deferTools);
  tools.register(toolDescribeTool, deferTools);
  if (compact) {
    tools.register(resolveTool);
    tools.register(executeTool);
  }
  for (const name of excluded) {
    tools.remove(name);
  }
  return tools;
}

export async function bootstrap(opts: {
  clientMode?: import("../extensions/types.js").RunMode;
  cwd?: string;
  fsRoots?: readonly string[];
  filePolicy?: HostFilePolicy;
  editor?: AgentDeps["editor"];
  executionTarget?: ExecutionTarget;
  model?: string;
  sessionId?: string;
  continueLast?: boolean;
  forkSession?: boolean;
  sessionName?: string;
  env?: NodeJS.ProcessEnv;
  trustPrompt?: (resources: readonly string[]) => Promise<boolean>;
  workspaceSession?: WorkspaceSession;
  mcpServers?: Readonly<Record<string, McpConnectionConfig>>;
  automationFlow?: string;
}): Promise<Harness> {
  let env = applyStoredCredentials(automationEnvironment(withoutEnterpriseTokens(opts.env ?? process.env), opts.automationFlow));
  const executionTarget = normalizeExecutionTarget(opts.executionTarget);
  let config = buildConfig({ cwd: opts.cwd, model: opts.model, env });
  let fsRoots = resolveWorkspaceRoots({ cwd: config.cwd, explicit: opts.fsRoots, env });
  let rootsConfigured = fsRoots.length > 0 || env["TALOS_CONFINE_FS"] === "1";

  const tools = createToolRegistry(env);
  registerComputerUse(tools, env);
  const browser = registerBrowserTools(tools, env);

  const accountStamp=()=>cliModelAccountStamp("claude",env)+":"+cliModelAccountStamp("codex",env);
  let modelAccountStamp=accountStamp();
  const modelDiscoveryLifetime=new AbortController();
  const budget = runBudget(env);
  let providers = defaultRegistry(env, { budget });

  let preferredModel = config.model;
  let sessionModel: string | undefined;
  const servesSessionModel = (model: string) => providers.resolve(model)?.provider.id === model.split("/")[0];
  const desiredModel = () => sessionModel && servesSessionModel(sessionModel) ? sessionModel : preferredModel;
  {
    const startup = resolveStartupModel(providers, preferredModel);
    if (startup.model !== config.model) config = { ...config, model: startup.model };
  }

  const trust = await resolveProjectTrust({
    cwd: config.cwd,
    env,
    defaultTrust: parseDefaultTrust(env["TALOS_DEFAULT_TRUST"]),
    prompt: opts.trustPrompt,
  });
  const projectTrusted = trust.trusted;
  if (!projectTrusted) {
    const { permMode, bypassLevel, statusLine } = buildConfig({ cwd: opts.cwd, model: opts.model, env, projectTrusted });
    config = { ...config, permMode, bypassLevel, statusLine };
  }
  const mainAgent = chosenMainAgent(config.cwd, env, projectTrusted);
  const agentModel = mainAgent?.model && !opts.model ? providers.resolve(mainAgent.model) : null;
  if (agentModel) { preferredModel = `${agentModel.provider.id}/${agentModel.modelId}`; config = { ...config, model: preferredModel }; }
  const permissionState = loadPermissionState(env, config.cwd, projectTrusted);
  if (permissionState.mode && !env["TALOS_PERM_MODE"] && config.permMode !== "plan") config = { ...config, permMode: permissionState.mode };
  assertMinimumVersion(env, TALOS_VERSION);
  managedHooks(env);
  flowPermissionRules(env);
  applyNetworkSettings(env);
  config = governedConfig(env, config);
  if (permissionState.roots?.length) { fsRoots = resolveWorkspaceRoots({ cwd: config.cwd, explicit: [...fsRoots, ...permissionState.roots], env: {} }); rootsConfigured = true; }
  const foldersWithSaved = withSavedFolders(config.cwd, env, fsRoots);
  if (foldersWithSaved.length > fsRoots.length) { fsRoots = resolveWorkspaceRoots({ cwd: config.cwd, explicit: foldersWithSaved, env: {} }); rootsConfigured = true; }
  env = pluginScopeEnvironment(env, config.cwd, projectTrusted);
  if (trust.persist) writeTrustDecision(env, config.cwd, projectTrusted ? "trust" : "deny");
  if (projectTrusted && !safeMode(env) && env["TALOS_NO_SKILLS"] !== "1") await askInheritedSkills(config.cwd, env, opts.trustPrompt);

  const packages = resolvePackages(env, [], { cwd: config.cwd, projectTrusted });

  const host = new ExtensionHost(tools, config.cwd, env);
  const sessionMcpServers = opts.mcpServers;
  const mcp = new McpRuntime(tools, env, config.cwd, () => companyMcpServers(env, safeMode(env) ? { ...sessionMcpServers } : { ...(projectTrusted ? approvedProjectServers(env, config.cwd) : {}), ...configuredMcpServers(env), ...sessionMcpServers }));
  const samplingModel = sessionSamplingModel({ model: () => config.model, resolve: model => providers.resolve(model), session: () => ({ id: session.id, dir: config.sessionDir }) });
  mcp.setSamplingModel(samplingModel);
  if (fsRoots.length) await mcp.setRoots(fsRoots);
  const waitMcp = opts.clientMode !== "tui";
  const mcpReady = mcp.reload();
  mcpReady.catch(() => {});
  const hookEvaluator: import("../hooks/bind.js").HookBindingOptions["evaluate"] = (hook, payload, signal) => {
    const resolved = providers.resolve(!hook.model || hook.model === "inherit" ? config.model : hook.model);
    if (!resolved) throw new Error("Modello di valutazione hook non disponibile");
    return evaluateHook(hook, payload, { provider: trackSessionUsage(resolved.provider, config.sessionDir, session.id, () => {}, "auxiliary"),
      model: resolved.modelId, tools, cwd: config.cwd, env, signal });
  };
  let sessionEffects: SessionStartEffects | undefined;
  const onSessionStart: import("../hooks/bind.js").HookBindingOptions["onSessionStart"] = async (result, context, signal) => {
    if (!sessionEffects) throw new Error("SessionStart: host non inizializzato");
    await sessionEffects.apply(result, context, signal);
  };
  const hookScratchpad = (): { scratchpad_dir?: string } => {
    const dir = sessionTempDir(env, config.sessionDir, session.id);
    return dir ? { scratchpad_dir: pathJoin(dir, "scratchpad") } : {};
  };
  const hookModel = (): { model: string; context_window: { context_window_size: number } } => ({ model: config.model, context_window: { context_window_size: contextWindowFor(config.model, config.contextWindow) } });
  const plugins = new PluginRuntime(host, tools, env, config.cwd, () => ({ session_id: session.id, transcript_path: sessionLogFile(config.sessionDir, session.id), permission_mode: config.permMode, ...hookModel(), ...hookScratchpad() }), hookEvaluator, onSessionStart);
  plugins.mcp.setSamplingModel(samplingModel);
  if (fsRoots.length) await plugins.mcp.setRoots(fsRoots);
  const hooks = new HookRuntime(host, env, config.cwd, projectTrusted, () => ({ session_id: session.id, transcript_path: sessionLogFile(config.sessionDir, session.id), permission_mode: config.permMode, ...hookModel(), ...hookScratchpad() }), hookEvaluator, onSessionStart);
  await host.loadDir(false, projectTrusted);
  for (const ext of packages.extensions) {
    try {
      await host.loadModule(ext);
    } catch (err) {
      process.stderr.write(`[pkg] errore estensione ${ext}: ${(err as Error).message}\n`);
    }
  }

  registerExtensionTools(tools, host);

  const skillsDisabled = env["TALOS_NO_SKILLS"] === "1";
  const approvedSkillPaths = new Set<string>();
  const extraSkillPaths = [
    ...(safeMode(env) ? "" : env["TALOS_SKILLS"] ?? "").split(",").map((p) => p.trim()).filter(Boolean),
    ...packages.skills,
  ];
  const findSkills = (): readonly Skill[] => [...discoverSkills(config.cwd, {
    env,
    extraPaths: [...extraSkillPaths, ...approvedSkillPaths],
    disabled: skillsDisabled,
    projectTrusted,
  }), ...plugins.skills()];
  let skills = findSkills();
  rememberSkillFolders(config.cwd, skills);
  const skillCommandsEnabled = env["TALOS_SKILL_COMMANDS"] !== "0";
  let skillBlock = skillsSystemBlock(skills);
  let workspaceBlock = workspaceSystemBlock(config.cwd, fsRoots);
  const authoringBlock = authoringSystemBlock(tools.compact, skillsDisabled);
  const systemParts = [config.system, workspaceBlock, skillBlock, authoringBlock, clientPresentationGuidance(opts.clientMode ?? "sdk")].filter(Boolean);
  const systemWithSkills = systemParts.join("\n\n");

  let unextendedSystem = systemWithSkills;
  let appliedSystem = host.applySystem(unextendedSystem);
  config = { ...config, system: appliedSystem };

  const refreshSkills = (): readonly Skill[] => {
    for (const name of (env["TALOS_EXCLUDE_TOOLS"] ?? "").split(",").map(name => name.trim()).filter(Boolean)) tools.remove(name);
    const next = findSkills();
    const nextBlock = skillsSystemBlock(next);
    let system = config.system === appliedSystem ? unextendedSystem : config.system;
    if (skillBlock && system.includes(`\n\n${skillBlock}`)) {
      system = system.replace(`\n\n${skillBlock}`, nextBlock ? `\n\n${nextBlock}` : "");
    } else if (nextBlock) {
      system = `${system}\n\n${nextBlock}`;
    }
    unextendedSystem = system;
    appliedSystem = host.applySystem(unextendedSystem);
    config = { ...config, system: appliedSystem };
    skills = next;
    rememberSkillFolders(config.cwd, next);
    skillBlock = nextBlock;
    return skills;
  };
  registerPluginTools(tools, env, { runtime: plugins, refreshSkills });
  tools.register(monitorTool, true);
  registerMcpTools(tools, env, mcp, plugins.mcp);
  registerMcpEventsTool(tools, [mcp, plugins.mcp]);
  registerModServices(tools, () => providers, () => config);
  registerWebSearch(tools, () => providers, () => config);
  registerMediaTools(tools, env);
  registerAutomationTools(tools, env, { trusted: projectTrusted, personAnswers: () => host.currentMode === "tui" });
  registerPluginEvalTools(tools, env, (model?: string) => { const resolved = providers.resolve(model ?? config.model); if (!resolved) throw new Error("Modello eval non disponibile"); return { provider: resolved.provider, config: { ...config, model: resolved.modelId } }; });
  registerWorkflowTools(tools, env, projectTrusted, modelCompleter(providers, () => config));
  registerSecurityTools(tools, env);
  registerMarketplaceTools(tools, env, async signal => { await plugins.reload(signal); refreshSkills(); });
  registerHookTools(tools, hooks, plugins);
  registerSkillManagementTools(tools, env, refreshSkills, path => { approvedSkillPaths.add(path); refreshSkills(); });
  registerSkillConvertTool(tools, host, env);
  await new SkillPackages({ tools, host, env, skills: () => skills, refresh: refreshSkills }).sync();

  prepareSessionStorage(config, env);
  rememberProjectFolder(config, env);
  const sourceId = opts.sessionId ?? (opts.continueLast ? latestSessionId(config.sessionDir) : undefined);
  const resumeId = opts.forkSession ? forkForLaunch(config.sessionDir, sourceId) : sourceId;
  const protectStorage = (id: string) => protectSessionStorage(config.sessionDir,
    [id, config.roomStoreId, config.planStoreId].filter((value): value is string => Boolean(value)), env, config.cwd);
  let releaseStorage = resumeId ? protectStorage(resumeId) : () => {};
  const workSessions = new Set<string>();
  let session: Session;
  try {
    if (resumeId) migrateLegacySessionQuietly(config.sessionDir, resumeId);
    session = resumeId ? Session.load(config.sessionDir, resumeId, { cold: true }) : Session.create(config.sessionDir);
    if (!resumeId) releaseStorage = protectStorage(session.id);
  } catch (error) { releaseStorage(); throw error; }
  const followSessionModel = (model: string | undefined) => {
    sessionModel = model;
    const startup = resolveStartupModel(providers, desiredModel());
    if (startup.model !== config.model) config = { ...config, model: startup.model };
  };
  if (resumeId && opts.model === undefined) followSessionModel(lastSessionModel(config.sessionDir, session.id));
  const maintain = (): void => { maintainSessionStorage(env, config.cwd); try { sweepSessionTemp(env, { cwd: config.cwd }); } catch { } };
  const firstMaintenance = setTimeout(maintain, STARTUP_MAINTENANCE_DELAY_MS);
  firstMaintenance.unref();
  const maintenanceTimer = setInterval(maintain, 3_600_000);
  maintenanceTimer.unref();
  if (opts.sessionName && opts.sessionName !== session.name) session.setName(opts.sessionName);
  let shared = opts.workspaceSession;
  const openWorkspaceSession = (): WorkspaceSession | undefined => {
    if (env["TALOS_WORKSPACE_SESSIONS"] === "0") return undefined;
    if (shared?.owns(config.cwd, session.id, executionTarget)) return shared;
    try {
      return new WorkspaceSession({ cwd: config.cwd, sessionId: session.id, label: session.name ?? session.id,
        model: config.model, env, executionTarget });
    } catch (error) {
      process.stderr.write(`[talos] coordinamento fra sessioni non disponibile: ${(error as Error).message}\n`);
      return undefined;
    }
  };
  let workspaceSession = openWorkspaceSession();
  const closeWorkspaceSession = (): void => { if (workspaceSession !== shared) workspaceSession?.close(); };
  const renewWorkspaceSession = (): void => {
    closeWorkspaceSession();
    workspaceSession = openWorkspaceSession();
  };

  host.bind({
    environment: () => env,
    createToolContext: (signal, ui) => { const owner = session; return preparationToolContext({
      publishSessionNotice:text=>host.currentContext().ui.notify(text),
      resolveSessionAppendTarget:(id,signal)=>kingdomLive.appendTarget(owner.id,id,signal),
      appendSessionNote: (id, message) => { signal.throwIfAborted(); if (session !== owner) throw new Error("La conversazione della nota è cambiata"); return owner.append(message, id); },
      cwd: config.cwd, projectTrusted, env: plugins.environment(), signal, tools, sessionId: session.id, sessionDir: config.sessionDir,
      sessionMessages: () => session.nodeChain().map(node => node.message),
      readSettings: input => readPlainSettings(config, input, { env, trusted: projectTrusted, session }),
      get modelContext() { return sessionModelContext(session,config); },
      get fsRoots() { return rootsConfigured ? fsRoots : undefined; }, currentFsRoots: () => rootsConfigured ? fsRoots : undefined,
      ...(opts.filePolicy ? { filePolicy: opts.filePolicy } : {}), ...(opts.editor ? { editor: opts.editor } : {}), executionTarget,
      guardToolCall: call => guardPermissionMode(config.permMode, call),
      permissionDecision: call => ruleDecision({ env, cwd: config.cwd, trusted: projectTrusted, session }, call),
      emitLifecycle: (event, data, eventSignal) => host.emit("lifecycle", { event, data: { ...data, session_id: session.id }, signal: eventSignal }),
      confirm: async (action, detail, requestSignal = signal, origin) => {
        requestSignal.throwIfAborted();
        if (["plan", "dontAsk"].includes(config.permMode)) return false;
        if (config.permMode === "bypassPermissions" && bypassAccepts(config.bypassLevel, action)) return true;
        const allowed = await ui.confirm("Consenti: " + action, detail, requestSignal, origin);
        requestSignal.throwIfAborted(); return allowed && !["plan", "dontAsk"].includes(config.permMode);
      },
      ask: (question, _choices, requestSignal = signal) => { requestSignal.throwIfAborted(); return ui.input(question); },
    }, host); },
    isProjectTrusted: () => projectTrusted,
    contextUsage: () => ({
      tokens: estimateTokens(config.system) + estimateMessagesTokens(session.history()) + estimateToolDefinitionTokens(tools.defs()),
      window: contextWindowFor(config.model, config.contextWindow),
    }),
    systemPrompt: () => config.system,
    registerProvider: (name, cfg) =>
      providers.register(
        new OpenAICompatProvider(name, cfg.label ?? name, cfg.baseUrl ?? "", cfg.apiKey ?? "", cfg.models ?? []),
      ),
    unregisterProvider: (name) => {
      providers.remove(name);
    },
    setSessionName: (name) => session.setName(name),
    setLabel: () => {},
    appendEntry: (type, data) =>
      session.append({ role: "user", content: [{ type: "text", text: `[${type}] ${JSON.stringify(data ?? {})}` }] }),
    sessionEntries: () => session.tree(),
    sessionLeafId: () => session.head,
  });

  sessionEffects = new SessionStartEffects({ cwd: () => config.cwd, roots: () => fsRoots, session: () => session.id, empty: () => !session.head, reloadSkills: () => { refreshSkills(); }, host });
  await plugins.reload(undefined, { mcp: waitMcp ? "wait" : "background" });
  await hooks.reload();
  if (waitMcp) await mcpReady;
  const mcpStartup = Promise.all([mcpReady.catch(() => {}), plugins.mcpSettled()]).then(() => {});
  refreshSkills();
  const withPluginProviders = resolveStartupModel(providers, preferredModel);
  if (withPluginProviders.model !== config.model) config = { ...config, model: withPluginProviders.model };

  await host.emit("project_trust", {
    trusted: projectTrusted,
    cwd: config.cwd,
    resources: trust.resources,
    source: trust.source,
  });

  const scheduledWorkflows = scheduledWorkflowStarter({ env, trusted: projectTrusted, cwd: () => config.cwd, mode: () => host.currentMode, permMode: () => config.permMode,
    context: signal => host.currentContext().createToolContext?.(signal), notify: (text, level) => host.currentContext().ui.notify(text, level) });
  const stopScheduledPrompts = startScheduledPrompts(env, () => session.id, scheduledWorkflows.start);
  const stopMarketplaceUpdates = startMarketplaceUpdates(env, config.cwd);
  const execution = new SessionExecution(); let stopCommands = () => {}; let pluginWatcher: PluginChangeWatcher | undefined;
  const harness: Harness = {
    budget,
    mcpStartup,
    get config() {
      return config;
    },
    set config(requested: PiConfig) {
      const next = governedConfig(env, requested);
      const changedWorkspace = config.cwd !== next.cwd;
      if (changedWorkspace) throw new Error("Usa openWorkspace per cambiare progetto e ricreare trust, plugin e MCP");
      const changedStorage = config.sessionDir !== next.sessionDir || config.roomStoreId !== next.roomStoreId || config.planStoreId !== next.planStoreId;
      const changedKeys = Object.keys(next).filter(key => config[key as keyof PiConfig] !== next[key as keyof PiConfig]);
      const previous = config;
      config = next;
      if (changedKeys.length) void host.emit("lifecycle", { event: "ConfigChange", data: { keys: changedKeys } }).then(checks => {
        const refused = checks.find(check => check.block), reverted = refused ? revertedConfig(previous, next, config) : undefined;
        if (!refused || !reverted) return;
        config = governedConfig(env, reverted);
        host.currentContext().ui.notify(`Modifica delle impostazioni annullata da un hook: ${refused.reason ?? "non permessa"}`, "warn");
      }).catch(() => {});
      if (changedStorage) { const releasePrevious = releaseStorage; releaseStorage = protectStorage(session.id); releasePrevious(); }
      if (changedWorkspace) renewWorkspaceSession();
    },
    tools, execution,
    env,
    get providers() {
      return providers;
    },
    host,
    get session() {
      return session;
    },
    get skills() {
      return skills;
    },
    reloadSkills: refreshSkills,
    skillCommandsEnabled,
    projectTrusted,
    packages,
    get fsRoots() { return fsRoots; },
    async updateWorkspaceRoots(paths, confirm, signal, source = "register_repo_root") {
      const before = fsRoots;
      const normalize = () => resolveWorkspaceRoots({ cwd: config.cwd, explicit: paths, env: {} });
      const next = normalize();
      if (JSON.stringify(next) === JSON.stringify(before)) return before;
      signal.throwIfAborted();
      if (!await confirm("permission_rule_ask", "Modifica directory del workspace:\n" + JSON.stringify({ before, after: next }, null, 2), signal)) throw new Error("Directory workspace non autorizzate");
      signal.throwIfAborted();
      if (fsRoots !== before || JSON.stringify(normalize()) !== JSON.stringify(next)) throw new Error("Directory workspace cambiate durante la conferma");
      try { await mcp.setRoots(next, signal); await plugins.mcp.setRoots(next, signal); signal.throwIfAborted(); }
      catch (error) { await mcp.setRoots(before); await plugins.mcp.setRoots(before); throw error; }
      fsRoots = next; rootsConfigured = true; sessionEffects?.revalidate();
      const nextBlock = workspaceSystemBlock(config.cwd, next);
      const replace = (system: string) => workspaceBlock ? system.replace(workspaceBlock, nextBlock) : system + (nextBlock ? "\n\n" + nextBlock : "");
      unextendedSystem = replace(unextendedSystem); appliedSystem = replace(appliedSystem);
      config = { ...config, system: replace(config.system) }; workspaceBlock = nextBlock;
      for (const directory of next.filter(path => ![config.cwd, ...before].some(root => insideStrict(root, path))))
        if (source !== "permission_update") void host.emit("lifecycle", { event: "DirectoryAdded", data: { directory, source, cwd: config.cwd, session_id: session.id }, signal }).catch(error => process.stderr.write(`DirectoryAdded: ${String(error)}\n`));
      return fsRoots;
    },
    async openWorkspace(path, confirm, signal, factory = bootstrap) {
      const canonical = () => resolveWorkspaceRoots({ cwd: config.cwd, explicit: [path], env: {} })[0] ?? config.cwd;
      const next = canonical(); if (next === config.cwd) return harness;
      signal.throwIfAborted();
      if (!await confirm("permission_rule_ask", "Apri un nuovo workspace e una nuova sessione: " + next, signal)) throw new Error("Cambio workspace non autorizzato");
      signal.throwIfAborted(); if (canonical() !== next) throw new Error("Workspace cambiato durante la conferma");
      const replacement = await factory({ ...opts, cwd: next, fsRoots: [], model: preferredModel, sessionId: undefined, continueLast: false, sessionName: undefined,
        env: { ...opts.env ?? process.env, TALOS_WORKSPACE_ROOTS: "[]", TALOS_EXTRA_ROOTS: "" },
        trustPrompt: async request => confirm("permission_rule_ask", "Fiducia nelle risorse del nuovo progetto:\n" + JSON.stringify(request), signal) });
      try {
        signal.throwIfAborted();
        await replacement.host.emit("lifecycle", { event: "CwdChanged", data: { old_cwd: config.cwd, new_cwd: next, cwd: next, session_id: replacement.session.id }, signal });
        return replacement;
      } catch (error) { replacement.dispose?.(); throw error; }
    },
    ...(opts.filePolicy ? { filePolicy: opts.filePolicy } : {}),
    ...(opts.editor ? { editor: opts.editor } : {}),
    executionTarget,
    get workspaceSession() { return workspaceSession; },
    adoptWorkspaceSession(channel: WorkspaceSession) {
      if (!channel.owns(config.cwd, session.id, executionTarget)) return false;
      if (channel === workspaceSession) return true;
      closeWorkspaceSession();
      shared = channel;
      workspaceSession = channel;
      return true;
    },
    mcp, plugins, hooks,
    workSessionIds: () => [...new Set([...workSessions, session.id])],
    dispose() { void browser?.close().catch(() => {});modelDiscoveryLifetime.abort();pluginWatcher?.close();stopCommands(); sessionEffects?.close(); scheduledWorkflows.close(); stopScheduledPrompts(); stopMarketplaceUpdates(); for (const id of new Set([...workSessions, session.id])) { workflowJobs.stopSession(id); monitors.stopSession(id); void terminalManager.closeSession(id); } hooks.close(); mcp.close(); plugins.close(); closeWorkspaceSession(); workspaceSession = undefined; releaseStorage(); clearTimeout(firstMaintenance); clearInterval(maintenanceTimer); },
    async approveModel(model: string) {
      if (model === config.model) return;
      const refused = (await host.emit("lifecycle", { event: "PreModelSwitch", data: { model, previous: config.model } })).find(check => check.block);
      if (refused) throw new Error(`Cambio di modello bloccato da un hook: ${refused.reason ?? "non permesso"}`);
    },
    setModel(model: string) {
      const previous = config.model;
      config = { ...config, model };
      forgetPausedModels();
      preferredModel = model;
      sessionModel = undefined;
      void host.emit("lifecycle", { event: "PostModelSwitch", data: { model, previous } });
    },
    async refreshModels(options={}){
      const signal=AbortSignal.any([modelDiscoveryLifetime.signal,options.signal??AbortSignal.timeout(20000)]);
      for(let attempt=0;attempt<2;attempt++){
        if(modelAccountStamp!==accountStamp())harness.reloadProviders();
        await providers.refreshModels({...options,signal,localOnly:offlineMode(env)});
        if(modelAccountStamp===accountStamp())break;
      }
      signal.throwIfAborted();
      const startup=resolveStartupModel(providers,desiredModel());
      if(!execution.busy&&startup.model!==config.model)config={...config,model:startup.model};
    },
    reloadProviders() {
      forgetPausedModels();
      const fresh = applyStoredCredentials(env);modelAccountStamp=accountStamp();
      providers = defaultRegistry(fresh, { budget });
      for (const [name, cfg] of host.providerDefinitions) {
        providers.register(new OpenAICompatProvider(name, cfg.label ?? name, cfg.baseUrl ?? "", cfg.apiKey ?? "", cfg.models ?? []));
      }
      const startup = resolveStartupModel(providers, desiredModel());
      if (startup.model !== config.model) config = { ...config, model: startup.model };
    },
    loadSession(id: string) {
      workSessions.add(session.id);
      const releaseNext = protectStorage(id);
      try {
        migrateLegacySessionQuietly(config.sessionDir, id);
        session = Session.load(config.sessionDir, id, { cold: true });
      }
      catch (error) { releaseNext(); throw error; }
      sessionEffects?.reset();
      releaseStorage();
      releaseStorage = releaseNext;
      followSessionModel(lastSessionModel(config.sessionDir, session.id));
      renewWorkspaceSession();
      return session;
    },
    newSession() {
      sessionEffects?.reset();
      workSessions.add(session.id);
      session = Session.create(config.sessionDir);
      const releaseNext = protectStorage(session.id);
      releaseStorage();
      releaseStorage = releaseNext;
      followSessionModel(undefined);
      renewWorkspaceSession();
      return session;
    },
    deps(confirm) {
      try { refreshSkills(); } catch { }
      workspaceSession?.update({ label: session.name ?? session.id, model: config.model });
      const defaultAgent = mainAgent ?? plugins.defaultAgent();
      const resolved = providers.resolve((mainAgent ? undefined : defaultAgent?.model) ?? config.model);
      if (!resolved) {
        const refused = refusedModel(env, config.model);
        if (refused) throw refused;
        const configured = providers.list().map((p) => p.id).join(", ") || "nessuno";
        throw new Error(
          `impossibile risolvere il modello "${config.model}". ` +
            `Provider configurati: ${configured}. ` +
            `Usa la sintassi provider/modello (es. anthropic/claude-sonnet-4-6) ` +
            `e imposta la chiave d'ambiente del provider.`,
        );
      }
      const runConfig = { ...config, model: resolved.modelId, ...(defaultAgent?.instructions ? { contextSources:{memoryFiles:config.contextSources?.memoryFiles??[],agents:[{agentType:defaultAgent.name,source:mainAgent?.source??"plugin",text:defaultAgent.instructions}]},system: config.system + (mainAgent ? "\n\n[MAIN_AGENT]\n" : "\n\n[PLUGIN_AGENT]\n") + defaultAgent.instructions } : {}) };
      return {
        execution,
        provider: resolved.provider,
        budget,
        projectTrusted,
        permissionState: {
          get: () => ({ mode: config.permMode, roots: fsRoots }),
          commit: async (next, signal) => { await harness.updateWorkspaceRoots(next.roots, async () => true, signal, "permission_update"); harness.config = { ...config, permMode: next.mode }; },
        },
        startPluginMonitors: (ctx, skill) => host.currentMode === "tui" ? plugins.startMonitors(ctx, skill) : Promise.resolve(),
        ...(config.fusion ? { fusionHarness: harness } : {}),
        tools: defaultAgent?.tools ? tools.scoped(defaultAgent.tools) : tools,
        session,
        config: runConfig,
        modelContextConfig:{system:config.system,model:config.model},
        confirm,
        host,
        mcpInstructions: () => [...mcp.instructions(), ...plugins.mcp.instructions()],
        resolveSkillModel: model => providers.resolve(model) ?? undefined, evaluateHook: hookEvaluator,
        resolveCommand: async (input, beforeExpand) => {
          const match = /^\/([^\s]+)(?:\s+([\s\S]*))?$/.exec(input); if (!match) return;
          const name = match[1]!, args = match[2] ?? "";
          const command = host.commands.get(name);
          if (command?.prepare) { await beforeExpand?.("plugin"); return command.prepare(args, host.publicApi()); }
          const skill = skills.find(skill => skill.name === name || `skill:${skill.name}` === name);
          if (skill) { await beforeExpand?.("skill"); return { input, skill: { definition: skill, args, origin: "user" as const } }; }
          const mcpPrompt = resolvePromptCommand([...mcp.prompts(), ...plugins.mcp.prompts()], name, args);
          if (mcpPrompt) { await beforeExpand?.("mcp_prompt"); return { input, mcpPrompt }; }
        },
        env: plugins.environment(),
        executionTarget,
        ...(workspaceSession ? { workspaceSession } : {}),
        ...(rootsConfigured ? { fsRoots } : {}),
        ...(opts.filePolicy ? { filePolicy: opts.filePolicy } : {}),
        ...(opts.editor ? { editor: opts.editor } : {}),
        defaultShell: resolveShell("true").shell,
      };
    },
  };
  registerCoreConfiguration(host.configuration, { get: () => harness.config, set: value => { harness.config = value; },
    model: value => harness.setModel(value), approveModel: value => harness.approveModel?.(value), providers: () => harness.providers, env });
  stopCommands = attachCommandRuntime(harness, execution, opts.clientMode ?? "sdk");
  if (env["TALOS_PLUGIN_WATCH"] !== "0" && (env["TALOS_NO_GLOBAL_CONFIG"] !== "1" || plugins.watchPaths().roots.length)) {
    pluginWatcher = new PluginChangeWatcher({
      paths: () => plugins.watchPaths(),
      schedule: (work, signal) => host.commandQueue.enqueue(work, signal),
      refresh: async signal => {await plugins.reload(signal); refreshSkills(); plugins.errors.delete("watcher");},
      onError: () => {plugins.errors.set("watcher", "Impossibile aggiornare automaticamente i plugin; controllare file e limiti del watcher");},
    });
    await pluginWatcher.start();
  }
  return harness;
}
