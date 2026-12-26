import { isIP } from "node:net";
import type { SandboxNetworkRules } from "./sandbox-network-policy.js";

interface NetworkLimits { readonly network: boolean; readonly allowedDomains?: readonly string[] | null; readonly deniedDomains?: readonly string[]; readonly allowedPorts?: readonly number[]; readonly allowPrivateNetwork?: boolean }

export const filtersNetwork = (policy: NetworkLimits): boolean => policy.allowedDomains != null || Boolean(policy.deniedDomains?.length);

export function deniedDomain(denied: readonly string[] | undefined, hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.+$/, "");
  return (denied ?? []).some(rule => rule.startsWith("*.") ? host.endsWith(rule.slice(1)) : host === rule || !isIP(rule) && host.endsWith("." + rule));
}

export function proxyRules(policy: NetworkLimits, sessionHosts: readonly string[]): SandboxNetworkRules {
  return {
    allowedDomains: policy.network && policy.allowedDomains ? [...new Set([...policy.allowedDomains, ...sessionHosts])].slice(0, 100) : [],
    ...(policy.network && !policy.allowedDomains ? { anyDomain: true } : {}),
    deniedDomains: policy.deniedDomains, allowedPorts: policy.allowedPorts, allowPrivateNetwork: policy.allowPrivateNetwork,
  };
}
