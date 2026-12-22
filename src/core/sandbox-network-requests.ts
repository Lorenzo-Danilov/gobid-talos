import { normalizeSandboxNetworkRules } from "./sandbox-network-policy.js";
import { sandboxPolicy, saveSandboxPolicy } from "./sandbox.js";

const MAX_PENDING = 20;
let sessionHosts: readonly string[] = [];
let pendingHosts: readonly string[] = [];

function validHost(host: string): string | undefined {
  try { return normalizeSandboxNetworkRules({ allowedDomains: [host.toLowerCase()] }).allowedDomains[0]; } catch { return undefined; }
}

export function recordDeniedSandboxHost(host: string): void {
  const name = validHost(host);
  if (!name || pendingHosts.includes(name) || sessionHosts.includes(name) || pendingHosts.length >= MAX_PENDING) return;
  pendingHosts = [...pendingHosts, name];
}

export function takeDeniedSandboxHosts(): readonly string[] {
  const hosts = pendingHosts;
  pendingHosts = [];
  return hosts;
}

export function sessionSandboxHosts(): readonly string[] { return sessionHosts; }

export function allowSandboxHostForSession(host: string): void {
  const name = validHost(host);
  if (name && !sessionHosts.includes(name) && sessionHosts.length < 100) sessionHosts = [...sessionHosts, name];
}

export function allowSandboxHostAlways(env: NodeJS.ProcessEnv, host: string): void {
  const name = validHost(host);
  if (!name) return;
  const policy = sandboxPolicy(env), current = policy.allowedDomains ?? [];
  if (!current.includes(name)) saveSandboxPolicy(env, { ...policy, allowedDomains: [...current, name] });
  allowSandboxHostForSession(name);
}

export function resetSandboxHostRequests(): void { sessionHosts = []; pendingHosts = []; }
