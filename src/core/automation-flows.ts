import type { ManagedPolicy } from "./managed-policy.js";
import { cloneRuntimeEnvironment } from "./runtime-environment.js";
import { isRecord } from "./values.js";

export const AUTOMATION_FLOW_VARIABLE = "TALOS_AUTOMATION_FLOW";
export const AUTOMATION_FLOW_FIELDS = ["permissionModes", "allowedProviders", "allowedModels", "deniedModels", "maxEffort", "minimumVersion", "maximumVersion", "allowedMcpServers", "deniedMcpServers", "permissions",
  "allowManagedPermissionRulesOnly", "autoReview", "hooks", "allowManagedHooksOnly", "sandbox", "limits"] as const;

export interface FlowPermissions { readonly source: string; readonly permissions: unknown }
export interface AutomationFlow { readonly description?: string; readonly policy: ManagedPolicy; readonly permissions: readonly FlowPermissions[] }
export type AutomationFlows = Readonly<Record<string, AutomationFlow>>;

const MAX_FLOWS = 256, FLOW_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;
const KNOWN_FIELDS: ReadonlySet<string> = new Set(["description", ...AUTOMATION_FLOW_FIELDS]);

export interface FlowParser {
  readonly source: string;
  parse(fields: Readonly<Record<string, unknown>>, source: string): ManagedPolicy;
  invalid(field: string): Error;
}

export function parseAutomationFlows(value: unknown, { source, parse, invalid }: FlowParser): AutomationFlows | undefined {
  if (value === undefined) return undefined;
  if (!isRecord(value) || Object.keys(value).length > MAX_FLOWS) throw invalid("automationFlows");
  return Object.fromEntries(Object.entries(value).map(([name, fields]) => {
    const path = `automationFlows.${name}`;
    if (!FLOW_NAME.test(name) || !isRecord(fields)) throw invalid(path);
    const unknown = Object.keys(fields).find(field => !KNOWN_FIELDS.has(field));
    if (unknown !== undefined) throw invalid(`${path}.${unknown}`);
    if (fields["description"] !== undefined && typeof fields["description"] !== "string") throw invalid(`${path}.description`);
    if (fields["permissions"] !== undefined && !isRecord(fields["permissions"])) throw invalid(`${path}.permissions`);
    return [name, { ...(fields["description"] === undefined ? {} : { description: fields["description"] }), policy: parse(fields, `${source} (flusso ${name})`), permissions: fields["permissions"] === undefined ? [] : [{ source, permissions: fields["permissions"] }] }];
  }));
}

export function mergedFlows(strictest: (first: ManagedPolicy, second: ManagedPolicy) => ManagedPolicy): (first: AutomationFlows, second: AutomationFlows) => AutomationFlows {
  return (first, second) => ({ ...first, ...Object.fromEntries(Object.entries(second).map(([name, flow]) => {
    const other = Object.hasOwn(first, name) ? first[name] : undefined;
    return [name, other ? { ...flow, ...other, policy: strictest(other.policy, flow.policy), permissions: [...other.permissions, ...flow.permissions] } : flow];
  })) });
}

export function flowsWithoutHooks(flows: AutomationFlows): AutomationFlows {
  return Object.fromEntries(Object.entries(flows).map(([name, flow]) => [name, { ...flow, policy: { ...flow.policy, hooks: {} } }]));
}

export function automationFlowName(env: NodeJS.ProcessEnv): string | undefined {
  return env[AUTOMATION_FLOW_VARIABLE]?.trim() || undefined;
}

export function automationEnvironment(env: NodeJS.ProcessEnv, requested: string | undefined): NodeJS.ProcessEnv {
  if (requested === undefined) return env;
  const name = requested.trim(), current = automationFlowName(env);
  if (!name) throw new Error("Il nome del flusso di automazione è vuoto");
  if (current && current !== name) throw new Error(`Talos è già avviato con il flusso di automazione ${current}: non può passare a ${name}`);
  return current ? env : cloneRuntimeEnvironment(env, { [AUTOMATION_FLOW_VARIABLE]: name });
}
