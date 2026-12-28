import { automationFlowName, flowsWithoutHooks, parseAutomationFlows, type AutomationFlow, type AutomationFlows, type FlowPermissions } from "./automation-flows.js";
import { compareVersions } from "./version-compare.js";
import { existsSync, readdirSync, statSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { readConfigObject } from "./config-storage.js";
import type { PiConfig, TalosPermMode } from "./config.js";
import type { McpConnectionConfig } from "../mcp/config.js";
import { permissionGlob } from "./permission-glob.js";
import { PERMISSION_MODES } from "./permission-policy.js";
import { strictestPolicy } from "./policy-merge.js";
import { registryPolicy } from "./registry-policy.js";
import { insideWsl, windowsManagedFile, wslPath } from "./wsl-windows-policy.js";
import { normalizeSandboxNetworkRules, type SandboxNetworkRules } from "./sandbox-network-policy.js";
import { isRecord } from "./values.js";
import { oncePerPass } from "./read-pass.js";
import { parseReviewRules, type ReviewRules } from "./review-rules.js";
import { cappedLevel, EFFORT_LEVELS, type ModelEffort } from "../providers/model-effort.js";

type Fields = Readonly<Record<string, unknown>>;

export interface ManagedSandbox {
  readonly enabled?: boolean;
  readonly network?: boolean;
  readonly protectCredentials?: boolean;
  readonly networkRules?: SandboxNetworkRules;
  readonly deniedDomains?: readonly string[];
  readonly denyReadPaths: readonly string[];
}

export class ManagedPolicyError extends Error {
  override readonly name = "ManagedPolicyError";
}

export interface ManagedNetwork {
  readonly caFile?: string;
  readonly systemCa?: boolean;
  readonly clientCert?: string;
  readonly clientKey?: string;
  readonly clientCertHosts?: readonly string[];
}

export interface ManagedMcpRule {
  readonly name?: string;
  readonly url?: string;
  readonly command?: readonly string[];
}

export const COMPANY_KINDS = ["skills", "agents", "hooks", "mcp", "plugins"] as const;
export type CompanyKind = typeof COMPANY_KINDS[number];

export interface ManagedPolicy {
  readonly source?: string;
  readonly problem?: string;
  readonly permissionModes?: readonly string[];
  readonly allowedModels?: readonly (readonly string[])[];
  readonly deniedModels?: readonly string[];
  readonly remoteInstructions?: readonly string[];
  readonly remoteSkills?: readonly string[];
  readonly maxEffort?: Exclude<ModelEffort, "">;
  readonly autoReview?: ReviewRules;
  readonly allowedMarketplaces?: readonly (readonly string[])[];
  readonly minimumVersion?: string;
  readonly maximumVersion?: string;
  readonly allowedProviders?: readonly (readonly string[])[];
  readonly defaultPermissionMode?: TalosPermMode;
  readonly allowedMcpServers?: readonly (readonly ManagedMcpRule[])[];
  readonly deniedMcpServers?: readonly ManagedMcpRule[];
  readonly mcpServers?: Readonly<Record<string, McpConnectionConfig>>;
  readonly deniedMarketplaces?: readonly string[];
  readonly sessionPluginsDisabled?: boolean;
  readonly pluginFolders?: readonly string[];
  readonly companyOnly?: readonly CompanyKind[];
  readonly instructions?: readonly string[];
  readonly defaultModel?: string;
  readonly allowedHookDomains?: readonly (readonly string[])[];
  readonly backgroundAgentsDisabled?: boolean;
  readonly sandbox?: ManagedSandbox;
  readonly network?: ManagedNetwork;
  readonly telemetryEndpoint?: string;
  readonly limits?: { readonly turns?: number; readonly tokens?: number; readonly costUsd?: number };
  readonly automationFlows?: AutomationFlows;
  readonly hooks: Fields;
  readonly managedRulesOnly: boolean;
  readonly managedHooksOnly: boolean;
}

interface McpTarget { readonly url?: string; readonly command?: string; readonly args?: readonly string[] }
interface SandboxLimits {
  readonly enabled: boolean;
  readonly network: boolean;
  readonly protectCredentials: boolean;
  readonly allowedDomains?: readonly string[] | null;
  readonly deniedDomains?: readonly string[];
  readonly denyReadPaths: readonly string[];
}

const SYSTEM_FILES: Partial<Record<NodeJS.Platform, string>> = {
  darwin: "/Library/Application Support/Talos/managed.json",
  win32: "C:\\ProgramData\\Talos\\managed.json",
};
export const MANAGED_SYSTEM_FILE = SYSTEM_FILES[process.platform] ?? "/etc/talos/managed.json";
const MAX_EXTRA_FILES = 64;
const NO_POLICY: ManagedPolicy = { hooks: {}, managedRulesOnly: false, managedHooksOnly: false };
const ALWAYS_PERMITTED: readonly string[] = ["normal", "plan"];
const cache = new Map<string, { readonly key: string; readonly policy: ManagedPolicy }>();
const registryCache = new WeakMap<Fields, ManagedPolicy>();

const invalid = (source: string, field: string): Error => new ManagedPolicyError(`Regole aziendali non valide in ${source}: controlla ${field}`);

function systemPolicyFiles(systemFile: string): readonly string[] {
  const folder = join(dirname(systemFile), "managed.d");
  let names: readonly string[];
  try { names = readdirSync(folder); }
  catch (error) {
    if (["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) names = [];
    else throw new ManagedPolicyError(`Regole aziendali non leggibili in ${folder}: chiedi all'amministratore di controllare la cartella`);
  }
  const extra = names.filter(name => /^[^.].*\.json$/i.test(name)).sort();
  if (extra.length > MAX_EXTRA_FILES) throw new ManagedPolicyError(`Regole aziendali non valide in ${folder}: al massimo ${MAX_EXTRA_FILES} file`);
  return [...(existsSync(systemFile) ? [systemFile] : []), ...extra.map(name => join(folder, name))];
}

const WSL = insideWsl(), WINDOWS_FILES_MS = 60_000;
let windowsFiles: { readonly at: number; readonly files: readonly string[] } | undefined;
function windowsPolicyFiles(): readonly string[] {
  if (!windowsFiles || Date.now() - windowsFiles.at >= WINDOWS_FILES_MS) windowsFiles = { at: Date.now(), files: systemPolicyFiles(windowsManagedFile()) };
  return windowsFiles.files;
}

function policyFiles(env: NodeJS.ProcessEnv, systemFile: string): { readonly files: readonly string[]; readonly system: boolean } {
  const files = oncePerPass("policy-files:" + systemFile, () => [...systemPolicyFiles(systemFile), ...(systemFile === MANAGED_SYSTEM_FILE && WSL ? windowsPolicyFiles() : [])]), chosen = env["TALOS_MANAGED_PERMISSIONS"];
  return files.length ? { files, system: true } : { files: chosen ? [chosen] : [], system: false };
}

export function managedPolicyFiles(env: NodeJS.ProcessEnv, systemFile = MANAGED_SYSTEM_FILE): readonly string[] {
  return policyFiles(env, systemFile).files;
}

export function managedPolicyPath(env: NodeJS.ProcessEnv, systemFile = MANAGED_SYSTEM_FILE): string | undefined {
  return managedPolicyFiles(env, systemFile)[0];
}

export function managedAllowFiles(env: NodeJS.ProcessEnv, systemFile = MANAGED_SYSTEM_FILE): readonly string[] {
  const { files, system } = policyFiles(env, systemFile);
  return system || !registryManagedPolicy(env)?.managedRulesOnly ? files : [];
}

function readFields(source: string): Fields {
  try { return readConfigObject(source); }
  catch { throw new ManagedPolicyError(`Regole aziendali non leggibili in ${source}: chiedi all'amministratore di controllare il file`); }
}

const MAX_INSTRUCTIONS = 20_000;
const companyFolder = (folder: string): string => insideWsl() && /^[a-z]:[\\/]/i.test(folder) ? wslPath(folder) : folder;

function parsePolicy(raw: Fields, source: string): ManagedPolicy {
  const texts = (from: Fields, field: string): readonly string[] | undefined => {
    const value = from[field];
    if (value === undefined) return undefined;
    if (!Array.isArray(value) || value.length > 256 || value.some(item => typeof item !== "string" || !item.trim())) throw invalid(source, field);
    return value as string[];
  };
  const flag = (from: Fields, field: string): boolean | undefined => {
    const value = from[field];
    if (value !== undefined && typeof value !== "boolean") throw invalid(source, field);
    return value;
  };
  const group = (field: string): Fields | undefined => {
    const value = raw[field];
    if (value !== undefined && !isRecord(value)) throw invalid(source, field);
    return value;
  };
  const mcpRules = (value: unknown, field: string): readonly ManagedMcpRule[] | undefined => {
    if (value === undefined) return undefined;
    if (!Array.isArray(value) || value.length > 256) throw invalid(source, field);
    return value.map((item: unknown) => {
      const rule = typeof item === "string" ? { name: item } : item;
      if (!isRecord(rule) || !["name", "url", "command"].some(key => rule[key] !== undefined)
        || ["name", "url"].some(key => rule[key] !== undefined && (typeof rule[key] !== "string" || !rule[key]))) throw invalid(source, field);
      return { ...rule, command: texts(rule, "command") } as ManagedMcpRule;
    });
  };
  const sandboxRules = (from: Fields): ManagedSandbox => {
    const allowedDomains = texts(from, "allowedDomains");
    let networkRules: SandboxNetworkRules | undefined, deniedDomains: readonly string[] | undefined;
    try {
      networkRules = allowedDomains && normalizeSandboxNetworkRules({ allowedDomains, allowedPorts: from["allowedPorts"] as number[] | undefined,
        allowPrivateNetwork: flag(from, "allowPrivateNetwork") });
      deniedDomains = normalizeSandboxNetworkRules({ allowedDomains: [], deniedDomains: texts(from, "deniedDomains") }).deniedDomains;
    } catch { throw invalid(source, "sandbox"); }
    return { enabled: flag(from, "enabled"), network: flag(from, "network"), protectCredentials: flag(from, "protectCredentials"),
      ...(networkRules ? { networkRules } : {}), ...(deniedDomains ? { deniedDomains } : {}), denyReadPaths: texts(from, "denyReadPaths") ?? [] };
  };
  const text = (from: Fields, field: string): string | undefined => {
    const value = from[field];
    if (value !== undefined && (typeof value !== "string" || !value.trim())) throw invalid(source, field);
    return value;
  };
  const networkRules = (from: Fields): ManagedNetwork => {
    return { caFile: text(from, "caFile"), systemCa: flag(from, "systemCa"), clientCert: text(from, "clientCert"), clientKey: text(from, "clientKey"), clientCertHosts: texts(from, "clientCertHosts") };
  };
  const amounts = (from: Fields): ManagedPolicy["limits"] => Object.fromEntries(["turns", "tokens", "costUsd"].flatMap(field => {
    const value = from[field];
    if (value === undefined) return [];
    if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) throw invalid(source, `limits.${field}`);
    return [[field, value]];
  }));
  const review = group("autoReview");
  const reviewLists = (from: Fields): ReviewRules => { try { return parseReviewRules(from); } catch { throw invalid(source, "autoReview"); } };
  const limits = group("limits"), network = group("network"), sandbox = group("sandbox");
  const allowedModels = texts(raw, "allowedModels"), allowedMcpServers = mcpRules(raw["allowedMcpServers"], "allowedMcpServers"), deniedMcpServers = mcpRules(raw["deniedMcpServers"], "deniedMcpServers"), deniedMarketplaces = texts(raw, "deniedMarketplaces"), mcpServers = group("mcpServers"), allowedHookDomains = texts(raw, "allowedHookDomains"),
    kinds = texts(raw, "companyOnly"), companyOnly = COMPANY_KINDS.filter(kind => kinds?.includes(kind)), pluginFolders = texts(raw, "pluginFolders")?.map(companyFolder), instructions = text(raw, "instructions"), defaultModel = text(raw, "defaultModel"), allowedMarketplaces = texts(raw, "allowedMarketplaces");
  const effortCap = text(raw, "maxEffort"), maxEffort = EFFORT_LEVELS.find(level => level === effortCap), minimumVersion = text(raw, "minimumVersion"), maximumVersion = text(raw, "maximumVersion");
  const allowedProviders = texts(raw, "allowedProviders"), initialMode = text(raw, "defaultPermissionMode"), defaultPermissionMode = PERMISSION_MODES.find(mode => mode === initialMode);
  const automationFlows = parseAutomationFlows(raw["automationFlows"], { source, parse: parsePolicy, invalid: field => invalid(source, field) });
  if (effortCap !== undefined && !maxEffort) throw invalid(source, "maxEffort");
  if (minimumVersion !== undefined && !/^\d+\.\d+\.\d+$/.test(minimumVersion)) throw invalid(source, "minimumVersion");
  if (maximumVersion !== undefined && (!/^\d+\.\d+\.\d+$/.test(maximumVersion) || minimumVersion !== undefined && compareVersions(maximumVersion, minimumVersion) < 0)) throw invalid(source, "maximumVersion");
  for (const [name, server] of Object.entries(mcpServers ?? {}))
    if (!name.trim() || !isRecord(server) || ["command", "url"].filter(field => typeof server[field] === "string" && server[field]).length !== 1) throw invalid(source, `mcpServers.${name}`);
  if (kinds && companyOnly.length !== new Set(kinds).size) throw invalid(source, "companyOnly");
  if (pluginFolders?.some(folder => !isAbsolute(folder))) throw invalid(source, "pluginFolders");
  if (instructions && instructions.length > MAX_INSTRUCTIONS) throw invalid(source, "instructions");
  if (defaultModel && !/^[^/\s]+\/\S+$/.test(defaultModel)) throw invalid(source, "defaultModel");
  if (initialMode !== undefined && !defaultPermissionMode) throw invalid(source, "defaultPermissionMode");
  return {
    source,
    ...(maximumVersion ? { maximumVersion } : {}),
    ...(deniedMcpServers ? { deniedMcpServers } : {}),
    ...(pluginFolders ? { pluginFolders } : {}),
    ...(companyOnly.length ? { companyOnly } : {}),
    ...(instructions ? { instructions: [instructions] } : {}),
    ...(defaultModel ? { defaultModel } : {}),
    ...(allowedHookDomains ? { allowedHookDomains: [allowedHookDomains] } : {}),
    ...(flag(raw, "disableBackgroundAgents") ? { backgroundAgentsDisabled: true } : {}),
    ...(mcpServers ? { mcpServers: mcpServers as Readonly<Record<string, McpConnectionConfig>> } : {}),
    ...(deniedMarketplaces ? { deniedMarketplaces } : {}),
    ...(flag(raw, "disableSessionPlugins") ? { sessionPluginsDisabled: true } : {}),
    ...(allowedProviders ? { allowedProviders: [allowedProviders] } : {}),
    ...(defaultPermissionMode ? { defaultPermissionMode } : {}),
    permissionModes: texts(raw, "permissionModes"),
    ...(allowedModels ? { allowedModels: [allowedModels] } : {}),
    ...(review ? { autoReview: reviewLists(review) } : {}),
    deniedModels: texts(raw, "deniedModels"),
    remoteInstructions: texts(raw, "remoteInstructions"),
    remoteSkills: texts(raw, "remoteSkills"),
    ...(maxEffort ? { maxEffort } : {}),
    ...(allowedMarketplaces ? { allowedMarketplaces: [allowedMarketplaces] } : {}),
    ...(minimumVersion ? { minimumVersion } : {}),
    ...(allowedMcpServers ? { allowedMcpServers: [allowedMcpServers] } : {}),
    ...(sandbox ? { sandbox: sandboxRules(sandbox) } : {}),
    ...(network ? { network: networkRules(network) } : {}),
    telemetryEndpoint: text(raw, "telemetryEndpoint"),
    ...(limits ? { limits: amounts(limits) } : {}),
    ...(automationFlows ? { automationFlows } : {}),
    hooks: group("hooks") ?? {},
    managedRulesOnly: flag(raw, "allowManagedPermissionRulesOnly") === true,
    managedHooksOnly: flag(raw, "allowManagedHooksOnly") === true || companyOnly.includes("hooks"),
  };
}

export function checkManagedFields(raw: Fields, source: string): void { parsePolicy(raw, source); }

function filePolicy(source: string | undefined): ManagedPolicy {
  if (!source || !existsSync(source)) return NO_POLICY;
  const stat = statSync(source), key = `${stat.mtimeMs}:${stat.ctimeMs}:${stat.size}:${stat.ino}`, hit = cache.get(source);
  if (hit?.key === key) return hit.policy;
  const policy = parsePolicy(readFields(source), source);
  cache.set(source, { key, policy });
  return policy;
}

function registryManagedPolicy(env: NodeJS.ProcessEnv): ManagedPolicy | undefined {
  const registry = registryPolicy(env);
  if (!registry) return undefined;
  if (registry.state === "unknown") return { ...NO_POLICY, source: registry.source, permissionModes: [] };
  if (registry.state === "unreadable") return { source: registry.source, problem: `Regole aziendali non utilizzabili in ${registry.source} (${registry.reason}): chiedi all'amministratore di controllarle`,
    permissionModes: [], allowedModels: [[]], allowedProviders: [[]], allowedMcpServers: [[]], allowedMarketplaces: [[]], sessionPluginsDisabled: true, companyOnly: COMPANY_KINDS, allowedHookDomains: [[]], hooks: {}, managedRulesOnly: true, managedHooksOnly: true };
  const known = registryCache.get(registry.settings);
  if (known) return known;
  const policy = parsePolicy(registry.settings, registry.source);
  registryCache.set(registry.settings, policy);
  return policy;
}

function generalPolicy(env: NodeJS.ProcessEnv, systemFile: string): ManagedPolicy {
  const { files, system } = policyFiles(env, systemFile), registry = registryManagedPolicy(env);
  const policies = files.map(file => oncePerPass("policy:" + file, () => filePolicy(file))).filter(policy => policy !== NO_POLICY);
  const saved = policies.length ? policies.reduce(strictestPolicy) : NO_POLICY;
  const { mcpServers: _servers, pluginFolders: _folders, instructions: _instructions, defaultModel: _model, ...limitsOnly } = saved;
  const file = saved !== NO_POLICY && !system && registry ? limitsOnly : saved;
  if (!registry) return file;
  if (file === NO_POLICY) return registry;
  return strictestPolicy(registry, !system && registry.managedHooksOnly
    ? { ...file, hooks: {}, ...(file.automationFlows ? { automationFlows: flowsWithoutHooks(file.automationFlows) } : {}) } : file);
}

function activeFlow(env: NodeJS.ProcessEnv, policy: ManagedPolicy): AutomationFlow | undefined {
  const name = automationFlowName(env);
  if (!name || policy.problem) return undefined;
  const flow = policy.automationFlows && Object.hasOwn(policy.automationFlows, name) ? policy.automationFlows[name] : undefined;
  if (!flow) throw new ManagedPolicyError(`Il flusso di automazione ${name} non è nelle regole aziendali: chiedi all'amministratore di aggiungerlo in automationFlows`);
  return flow;
}

export function managedPolicy(env: NodeJS.ProcessEnv, systemFile = MANAGED_SYSTEM_FILE): ManagedPolicy {
  const general = generalPolicy(env, systemFile), flow = activeFlow(env, general);
  return flow ? strictestPolicy(general, flow.policy) : general;
}

export function managedFlowPermissions(env: NodeJS.ProcessEnv, systemFile = MANAGED_SYSTEM_FILE): readonly FlowPermissions[] {
  return activeFlow(env, generalPolicy(env, systemFile))?.permissions ?? [];
}

export function permittedMode(env: NodeJS.ProcessEnv, mode: TalosPermMode, policy = managedPolicy(env)): TalosPermMode {
  return !policy.permissionModes || ALWAYS_PERMITTED.includes(mode) || policy.permissionModes.includes(mode) ? mode : "normal";
}

export function permittedModes(env: NodeJS.ProcessEnv): readonly TalosPermMode[] {
  const policy = managedPolicy(env);
  return PERMISSION_MODES.filter(mode => permittedMode(env, mode, policy) === mode);
}

export function permitsBypass(env: NodeJS.ProcessEnv): boolean {
  return permittedMode(env, "bypassPermissions") === "bypassPermissions";
}

export function permittedModel(env: NodeJS.ProcessEnv, model: string, policy = managedPolicy(env)): boolean {
  const name = model.toLowerCase();
  const provider = name.split("/")[0]!;
  return (policy.allowedProviders ?? []).every(list => list.some(pattern => permissionGlob(pattern.toLowerCase(), provider)))
    && !policy.deniedModels?.some(pattern => permissionGlob(pattern.toLowerCase(), name))
    && (!policy.allowedModels || policy.allowedModels.every(list => list.some(pattern => permissionGlob(pattern, model))));
}

export function assertMinimumVersion(env: NodeJS.ProcessEnv, current: string, policy = managedPolicy(env)): void {
  const wanted = policy.minimumVersion;
  if (wanted && !(/^\d+\.\d+\.\d+/.test(current) && compareVersions(current, wanted) >= 0))
    throw new ManagedPolicyError(`Le regole aziendali chiedono Talos ${wanted} o successivo e qui c'è ${current}: aggiorna con talos update`);
  if (!withinMaximumVersion(current, policy))
    throw new ManagedPolicyError(`Le regole aziendali permettono Talos fino alla ${policy.maximumVersion} e qui c'è ${current}: installa una versione permessa, per esempio con npm install -g gobidgroup-talos@${policy.maximumVersion}`);
}

export function withinMaximumVersion(version: string, policy: Pick<ManagedPolicy, "maximumVersion">): boolean {
  return !policy.maximumVersion || /^\d+\.\d+\.\d+/.test(version) && compareVersions(version, policy.maximumVersion) <= 0;
}

export function initialPermissionMode(env: NodeJS.ProcessEnv): TalosPermMode {
  try {
    const policy = managedPolicy(env);
    return permittedMode(env, policy.defaultPermissionMode ?? "normal", policy);
  } catch { return "normal"; }
}

export function refusedModel(env: NodeJS.ProcessEnv, model: string): ManagedPolicyError | undefined {
  const policy = managedPolicy(env);
  return permittedModel(env, model, policy) ? undefined
    : new ManagedPolicyError(policy.problem ?? `Le regole aziendali non permettono il modello ${model} e con gli account collegati non ce n'è uno permesso`);
}

export function governedConfig<T extends Pick<PiConfig, "permMode" | "fusion"> & Partial<Pick<PiConfig, "effort">>>(env: NodeJS.ProcessEnv, config: T): T {
  const policy = managedPolicy(env), permMode = permittedMode(env, config.permMode, policy);
  const dropsFusion = Boolean(config.fusion) && !permittedModel(env, "fusion", policy);
  const effort = cappedLevel(config.effort, policy.maxEffort);
  if (permMode === config.permMode && !dropsFusion && effort === config.effort) return config;
  return { ...config, permMode, ...(effort === config.effort ? {} : { effort }), ...(dropsFusion ? { fusion: undefined } : {}) };
}

function matchesMcpRule(rule: ManagedMcpRule, name: string, target: McpTarget): boolean {
  return (rule.name === undefined || rule.name === name)
    && (rule.url === undefined || target.command === undefined && typeof target.url === "string" && permissionGlob(rule.url, target.url))
    && (rule.command === undefined || target.url === undefined && JSON.stringify(rule.command) === JSON.stringify([target.command, ...target.args ?? []]));
}

export function permittedMcpServers<T extends McpTarget>(env: NodeJS.ProcessEnv, servers: Readonly<Record<string, T>>, policy = managedPolicy(env)): Readonly<Record<string, T>> {
  const lists = policy.allowedMcpServers, denied = policy.deniedMcpServers, closed = policy.companyOnly?.includes("mcp") === true;
  const provided = (name: string, target: T): boolean => Object.hasOwn(policy.mcpServers ?? {}, name) && isDeepStrictEqual(policy.mcpServers![name], target);
  return lists || denied || closed ? Object.fromEntries(Object.entries(servers).filter(([name, target]) => !denied?.some(rule => matchesMcpRule(rule, name, target))
    && (provided(name, target) || !closed && (lists ?? []).every(rules => rules.some(rule => matchesMcpRule(rule, name, target)))))) : servers;
}

export function companyMcpServers(env: NodeJS.ProcessEnv, own: Readonly<Record<string, McpConnectionConfig>>): Readonly<Record<string, McpConnectionConfig>> {
  const policy = managedPolicy(env);
  return permittedMcpServers(env, { ...own, ...policy.mcpServers }, policy);
}

export function withManagedSandbox<T extends SandboxLimits>(env: NodeJS.ProcessEnv, policy: T, managed = managedPolicy(env).sandbox): T {
  if (!managed) return policy;
  const deniedDomains = [...new Set([...managed.deniedDomains ?? [], ...policy.deniedDomains ?? []])];
  return { ...policy, ...managed.networkRules, ...(deniedDomains.length ? { deniedDomains } : {}),
    enabled: managed.enabled === true || policy.enabled,
    network: managed.network !== false && policy.network,
    protectCredentials: managed.protectCredentials === true || policy.protectCredentials,
    denyReadPaths: [...new Set([...policy.denyReadPaths, ...managed.denyReadPaths])] };
}

export function assertSandboxExit(env: NodeJS.ProcessEnv): void {
  if (managedPolicy(env).sandbox?.enabled === true) throw new Error("La sandbox è imposta dalle regole aziendali: questo comando non può uscirne");
}

export function permittedHooks<T>(env: NodeJS.ProcessEnv, hooks: readonly T[]): readonly T[] {
  return managedPolicy(env).managedHooksOnly ? [] : hooks;
}

export function companyPluginFolders(env: NodeJS.ProcessEnv): readonly string[] {
  return managedPolicy(env).pluginFolders ?? [];
}

export function companyKindOnly(env: NodeJS.ProcessEnv, kind: CompanyKind): boolean {
  return managedPolicy(env).companyOnly?.includes(kind) === true;
}

export function companyInstructionsBlock(env: NodeJS.ProcessEnv): string {
  const texts = managedPolicy(env).instructions ?? [];
  return texts.length ? `# Company instructions\nWritten by the administrator of this computer. They win over project and user instructions, and never grant a permission.\n\n${texts.join("\n\n")}` : "";
}

export function initialModel(env: NodeJS.ProcessEnv, usual: string): string {
  try {
    const policy = managedPolicy(env), model = policy.defaultModel;
    return model && permittedModel(env, model, policy) ? model : usual;
  } catch { return usual; }
}

export function assertHookAddress(env: NodeJS.ProcessEnv, address: string): void {
  const lists = managedPolicy(env).allowedHookDomains, host = new URL(address).hostname.toLowerCase();
  if (lists?.some(list => !list.some(domain => domain.startsWith("*.") ? host.endsWith(domain.slice(1).toLowerCase()) : host === domain.toLowerCase())))
    throw new ManagedPolicyError(`Le regole aziendali non permettono hook verso ${host}`);
}

export function backgroundAgentsAllowed(env: NodeJS.ProcessEnv): boolean {
  return env["TALOS_BACKGROUND_AGENTS"] !== "0" && managedPolicy(env).backgroundAgentsDisabled !== true;
}

export function policyOrigins(env: NodeJS.ProcessEnv, systemFile = MANAGED_SYSTEM_FILE): Readonly<Record<string, readonly string[]>> {
  const { files, system } = policyFiles(env, systemFile), registry = registryPolicy(env), origins = new Map<string, string[]>();
  const strictHooks = !system && registryManagedPolicy(env)?.managedHooksOnly === true, strictRules = !system && registryManagedPolicy(env)?.managedRulesOnly === true;
  const add = (settings: Fields, source: string, ignored: readonly string[]): void => {
    for (const field of Object.keys(settings)) if (field !== "$schema" && !ignored.includes(field)) origins.set(field, [...origins.get(field) ?? [], source]);
  };
  if (registry?.state === "ready") add(registry.settings, registry.source, []);
  const ignored = [...(!system && registry ? ["mcpServers", "pluginFolders", "instructions", "defaultModel"] : []), ...(strictHooks ? ["hooks"] : []), ...(strictRules ? ["allow"] : [])];
  for (const file of files) if (existsSync(file)) add(readFields(file), file, ignored);
  return Object.fromEntries(origins);
}
