import { mergedFlows } from "./automation-flows.js";
import { compareVersions } from "./version-compare.js";
import type { ManagedNetwork, ManagedPolicy, ManagedSandbox } from "./managed-policy.js";
import { mergedReviewRules } from "./review-rules.js";
import { cappedLevel } from "../providers/model-effort.js";
import type { SandboxNetworkRules } from "./sandbox-network-policy.js";

type Covers = (wide: string, narrow: string) => boolean;
type Fields = Readonly<Record<string, unknown>>;

const UNREACHABLE: SandboxNetworkRules = Object.freeze({ allowedDomains: Object.freeze([]), allowedPorts: Object.freeze([443]), allowPrivateNetwork: false });
const CAREFUL_FIRST: readonly string[] = ["plan", "dontAsk", "normal", "acceptEdits", "auto", "bypassPermissions"];
const same: Covers = (wide, narrow) => wide === narrow;
const domainCovers: Covers = (wide, narrow) => wide === narrow || wide.startsWith("*.") && narrow.endsWith(wide.slice(1));
const hostCovers: Covers = (wide, narrow) => wide === "*" || domainCovers(wide.toLowerCase(), narrow.toLowerCase());

function both<T>(first: T | undefined, second: T | undefined, strictest: (first: T, second: T) => T): T | undefined {
  return first === undefined ? second : second === undefined ? first : strictest(first, second);
}

const narrowed = (covers: Covers) => (first: readonly string[], second: readonly string[]): readonly string[] => [...new Set([
  ...first.filter(item => second.some(other => covers(other, item))),
  ...second.filter(item => first.some(other => covers(other, item))),
])];
const everyList = <T>(first: readonly T[], second: readonly T[]): readonly T[] => [...first, ...second];
const onlyIfBoth = (first: boolean, second: boolean): boolean => first && second;
const ifEither = (first: boolean, second: boolean): boolean => first || second;

function reachable(first: SandboxNetworkRules, second: SandboxNetworkRules): SandboxNetworkRules {
  const allowedPorts = (first.allowedPorts ?? []).filter(port => second.allowedPorts?.includes(port));
  return allowedPorts.length ? { allowedDomains: narrowed(domainCovers)(first.allowedDomains, second.allowedDomains), allowedPorts,
    allowPrivateNetwork: first.allowPrivateNetwork === true && second.allowPrivateNetwork === true } : UNREACHABLE;
}

function strictestSandbox(first: ManagedSandbox, second: ManagedSandbox): ManagedSandbox {
  const networkRules = both(first.networkRules, second.networkRules, reachable);
  return { enabled: both(first.enabled, second.enabled, ifEither), network: both(first.network, second.network, onlyIfBoth),
    protectCredentials: both(first.protectCredentials, second.protectCredentials, ifEither), ...(networkRules ? { networkRules } : {}),
    ...(first.deniedDomains || second.deniedDomains ? { deniedDomains: [...new Set([...first.deniedDomains ?? [], ...second.deniedDomains ?? []])] } : {}),
    denyReadPaths: [...new Set([...first.denyReadPaths, ...second.denyReadPaths])] };
}

function strictestNetwork(preferred: ManagedNetwork, other: ManagedNetwork): ManagedNetwork {
  const identity = preferred.clientCert || preferred.clientKey ? preferred : other;
  return { caFile: preferred.caFile ?? other.caFile, systemCa: both(preferred.systemCa, other.systemCa, onlyIfBoth),
    clientCert: identity.clientCert, clientKey: identity.clientKey, clientCertHosts: both(preferred.clientCertHosts, other.clientCertHosts, narrowed(hostCovers)) };
}

function lowest(first: NonNullable<ManagedPolicy["limits"]>, second: NonNullable<ManagedPolicy["limits"]>): NonNullable<ManagedPolicy["limits"]> {
  return { ...first, ...Object.fromEntries(Object.entries(second).map(([kind, value]) => [kind, Math.min(value, first[kind as keyof typeof first] ?? value)])) };
}

function freeName(taken: Fields, name: string, attempt = 2): string {
  const candidate = `${name}-${attempt}`;
  return Object.hasOwn(taken, candidate) ? freeName(taken, name, attempt + 1) : candidate;
}

function allHooks(first: Fields, second: Fields): Fields {
  return Object.entries(second).reduce<Fields>((all, [name, hook]) => {
    const differs = Object.hasOwn(all, name) && JSON.stringify(all[name]) !== JSON.stringify(hook);
    return { ...all, [differs ? freeName({ ...all, ...second }, name) : name]: hook };
  }, first);
}

export function strictestPolicy(preferred: ManagedPolicy, other: ManagedPolicy): ManagedPolicy {
  return {
    source: [other.source, preferred.source].filter(Boolean).join(" e "),
    problem: preferred.problem ?? other.problem,
    permissionModes: both(preferred.permissionModes, other.permissionModes, narrowed(same)),
    allowedModels: both(preferred.allowedModels, other.allowedModels, everyList),
    deniedModels: both(preferred.deniedModels, other.deniedModels, everyList),
    remoteInstructions: both(preferred.remoteInstructions, other.remoteInstructions, everyList),
    remoteSkills: both(preferred.remoteSkills, other.remoteSkills, everyList),
    autoReview: both(preferred.autoReview, other.autoReview, mergedReviewRules),
    maxEffort: both(preferred.maxEffort, other.maxEffort, (first, second) => cappedLevel(first, second) ?? second),
    allowedMarketplaces: both(preferred.allowedMarketplaces, other.allowedMarketplaces, everyList),
    minimumVersion: both(preferred.minimumVersion, other.minimumVersion, (first, second) => compareVersions(first, second) >= 0 ? first : second),
    deniedMcpServers: both(preferred.deniedMcpServers, other.deniedMcpServers, everyList),
    mcpServers: both(preferred.mcpServers, other.mcpServers, (first, second) => ({ ...second, ...first })),
    deniedMarketplaces: both(preferred.deniedMarketplaces, other.deniedMarketplaces, everyList),
    sessionPluginsDisabled: both(preferred.sessionPluginsDisabled, other.sessionPluginsDisabled, ifEither),
    pluginFolders: both(preferred.pluginFolders, other.pluginFolders, everyList),
    companyOnly: both(preferred.companyOnly, other.companyOnly, (first, second) => [...new Set([...first, ...second])]),
    instructions: both(preferred.instructions, other.instructions, everyList),
    defaultModel: preferred.defaultModel ?? other.defaultModel,
    allowedHookDomains: both(preferred.allowedHookDomains, other.allowedHookDomains, everyList),
    backgroundAgentsDisabled: both(preferred.backgroundAgentsDisabled, other.backgroundAgentsDisabled, ifEither),
    maximumVersion: both(preferred.maximumVersion, other.maximumVersion, (first, second) => compareVersions(first, second) <= 0 ? first : second),
    allowedProviders: both(preferred.allowedProviders, other.allowedProviders, everyList),
    defaultPermissionMode: both(preferred.defaultPermissionMode, other.defaultPermissionMode, (first, second) => CAREFUL_FIRST.indexOf(first) <= CAREFUL_FIRST.indexOf(second) ? first : second),
    allowedMcpServers: both(preferred.allowedMcpServers, other.allowedMcpServers, everyList),
    sandbox: both(preferred.sandbox, other.sandbox, strictestSandbox),
    network: both(preferred.network, other.network, strictestNetwork),
    telemetryEndpoint: preferred.telemetryEndpoint ?? other.telemetryEndpoint,
    limits: both(preferred.limits, other.limits, lowest),
    automationFlows: both(preferred.automationFlows, other.automationFlows, mergedFlows(strictestPolicy)),
    hooks: allHooks(other.hooks, preferred.hooks),
    managedRulesOnly: preferred.managedRulesOnly || other.managedRulesOnly,
    managedHooksOnly: preferred.managedHooksOnly || other.managedHooksOnly,
  };
}
