import { AUTOMATION_FLOW_VARIABLE, automationFlowName } from "./automation-flows.js";
import { readConfigObject } from "./config-storage.js";
import { managedPolicy, managedPolicyFiles, policyOrigins, type ManagedPolicy } from "./managed-policy.js";
import { normalizePermissionRules } from "./permission-rules.js";
import { registryRules, windowsPolicyWarning } from "./registry-policy.js";
import { cloneRuntimeEnvironment } from "./runtime-environment.js";

export interface EnterprisePermissions { readonly allow: readonly string[]; readonly ask: readonly string[]; readonly deny: readonly string[] }
export interface EnterpriseRules {
  readonly permissionModes?: readonly string[];
  readonly allowedModels?: readonly (readonly string[])[];
  readonly deniedModels?: readonly string[];
  readonly maxEffort?: string;
  readonly minimumVersion?: string;
  readonly maximumVersion?: string;
  readonly deniedMcpServers?: number;
  readonly companyMcpServers?: readonly string[];
  readonly deniedMarketplaces?: readonly string[];
  readonly sessionPluginsDisabled?: boolean;
  readonly pluginFolders?: readonly string[];
  readonly companyOnly?: readonly string[];
  readonly instructions?: readonly string[];
  readonly defaultModel?: string;
  readonly allowedHookDomains?: readonly (readonly string[])[];
  readonly backgroundAgentsDisabled?: boolean;
  readonly allowedProviders?: readonly (readonly string[])[];
  readonly defaultPermissionMode?: string;
  readonly allowedMcpServers?: number;
  readonly limits?: ManagedPolicy["limits"];
  readonly sandbox?: { readonly enabled?: boolean; readonly network?: boolean; readonly protectCredentials?: boolean };
  readonly hookEvents: readonly string[];
  readonly companyRulesOnly: boolean;
  readonly companyHooksOnly: boolean;
  readonly permissions: EnterprisePermissions;
}
export interface EnterpriseFlow { readonly name: string; readonly description?: string; readonly active: boolean; readonly rules: EnterpriseRules }
export interface EnterpriseView { readonly present: boolean; readonly sources: readonly string[]; readonly origins: Readonly<Record<string, readonly string[]>>; readonly problem?: string; readonly warning?: string; readonly activeFlow?: string; readonly rules: EnterpriseRules; readonly flows: readonly EnterpriseFlow[] }

const joined = (all: readonly EnterprisePermissions[]): EnterprisePermissions => ({
  allow: all.flatMap(rules => rules.allow), ask: all.flatMap(rules => rules.ask), deny: all.flatMap(rules => rules.deny),
});

function rulesOf(policy: ManagedPolicy, permissions: readonly EnterprisePermissions[]): EnterpriseRules {
  const { sandbox } = policy;
  return {
    ...(policy.permissionModes ? { permissionModes: policy.permissionModes } : {}),
    ...(policy.allowedModels ? { allowedModels: policy.allowedModels } : {}),
    ...(policy.deniedModels?.length ? { deniedModels: policy.deniedModels } : {}),
    ...(policy.maxEffort ? { maxEffort: policy.maxEffort } : {}),
    ...(policy.minimumVersion ? { minimumVersion: policy.minimumVersion } : {}),
    ...(policy.deniedMcpServers?.length ? { deniedMcpServers: policy.deniedMcpServers.length } : {}),
    ...(policy.mcpServers ? { companyMcpServers: Object.keys(policy.mcpServers) } : {}),
    ...(policy.deniedMarketplaces?.length ? { deniedMarketplaces: policy.deniedMarketplaces } : {}),
    ...(policy.pluginFolders ? { pluginFolders: policy.pluginFolders } : {}),
    ...(policy.companyOnly ? { companyOnly: policy.companyOnly } : {}),
    ...(policy.instructions ? { instructions: policy.instructions } : {}),
    ...(policy.defaultModel ? { defaultModel: policy.defaultModel } : {}),
    ...(policy.allowedHookDomains ? { allowedHookDomains: policy.allowedHookDomains } : {}),
    ...(policy.backgroundAgentsDisabled ? { backgroundAgentsDisabled: true } : {}),
    ...(policy.sessionPluginsDisabled ? { sessionPluginsDisabled: true } : {}),
    ...(policy.maximumVersion ? { maximumVersion: policy.maximumVersion } : {}),
    ...(policy.allowedProviders ? { allowedProviders: policy.allowedProviders } : {}),
    ...(policy.defaultPermissionMode ? { defaultPermissionMode: policy.defaultPermissionMode } : {}),
    ...(policy.allowedMcpServers ? { allowedMcpServers: Math.min(...policy.allowedMcpServers.map(list => list.length)) } : {}),
    ...(policy.limits ? { limits: policy.limits } : {}),
    ...(sandbox ? { sandbox: { enabled: sandbox.enabled, network: sandbox.network, protectCredentials: sandbox.protectCredentials } } : {}),
    hookEvents: Object.keys(policy.hooks),
    companyRulesOnly: policy.managedRulesOnly,
    companyHooksOnly: policy.managedHooksOnly,
    permissions: joined(permissions),
  };
}

export function enterpriseView(env: NodeJS.ProcessEnv): EnterpriseView {
  const activeFlow = automationFlowName(env);
  const general = managedPolicy(activeFlow ? cloneRuntimeEnvironment(env, { [AUTOMATION_FLOW_VARIABLE]: "" }) : env);
  const warning = windowsPolicyWarning(env), files = managedPolicyFiles(env), registry = registryRules(env, normalizePermissionRules);
  const fromFiles = files.map(path => { const saved = readConfigObject(path); return normalizePermissionRules(saved["permissions"] ?? saved); });
  const flows = Object.entries(general.automationFlows ?? {}).map(([name, flow]): EnterpriseFlow => ({
    name, ...(flow.description ? { description: flow.description } : {}), active: name === activeFlow,
    rules: rulesOf(flow.policy, flow.permissions.map(({ permissions }) => normalizePermissionRules(permissions))),
  }));
  return {
    present: Boolean(general.source), sources: [...files, ...(general.source && !files.length ? [general.source] : [])],
    origins: policyOrigins(env),
    ...(general.problem ? { problem: general.problem } : {}), ...(warning ? { warning } : {}), ...(activeFlow ? { activeFlow } : {}),
    rules: rulesOf(general, [...fromFiles, ...(registry ? [registry] : [])]), flows,
  };
}
