import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";
import { domainToASCII } from "node:url";
import { deniedDomain } from "./denied-domains.js";

export interface SandboxNetworkRules {
  readonly allowedDomains: readonly string[];
  readonly allowedPorts?: readonly number[];
  readonly allowPrivateNetwork?: boolean;
  readonly deniedDomains?: readonly string[];
  readonly anyDomain?: boolean;
}
function normalizeDomains(domains: readonly string[], limit: number): readonly string[] {
  if (!Array.isArray(domains) || domains.length > limit) throw new Error("Allowlist sandbox non valida");
  return Object.freeze([...new Set(domains.map((value: unknown) => {
    if (typeof value !== "string" || !value || value.length > 253 || /[\s/@?#%\\]/.test(value)) throw new Error("Dominio sandbox non valido");
    const wildcard = value.startsWith("*."), raw = wildcard ? value.slice(2) : value;
    const name = isIP(raw) ? raw.toLowerCase() : domainToASCII(raw).toLowerCase();
    if (!name || name.endsWith(".") || !isIP(name) && (!/^[a-z0-9.-]+$/.test(name) || name.split(".").some(part => !part || part.length > 63 || part.startsWith("-") || part.endsWith("-")))) throw new Error("Dominio sandbox non valido");
    if (wildcard && (isIP(name) || !name.includes("."))) throw new Error("Wildcard sandbox non valida");
    return (wildcard ? "*." : "") + name;
  }))]);
}
export function normalizeSandboxNetworkRules(rules: SandboxNetworkRules): SandboxNetworkRules {
  const allowedDomains = normalizeDomains(rules.allowedDomains, 100), deniedDomains = normalizeDomains(rules.deniedDomains ?? [], 500);
  const allowedPorts = [...new Set(rules.allowedPorts ?? [80, 443])];
  if (!allowedPorts.length || allowedPorts.length > 100 || allowedPorts.some(port => !Number.isInteger(port) || port < 1 || port > 65535)) throw new Error("Porte sandbox non valide");
  if (rules.allowPrivateNetwork !== undefined && typeof rules.allowPrivateNetwork !== "boolean") throw new Error("Policy rete privata non valida");
  return Object.freeze({ allowedDomains, allowedPorts: Object.freeze(allowedPorts), allowPrivateNetwork: rules.allowPrivateNetwork === true,
    ...(deniedDomains.length ? { deniedDomains } : {}), ...(rules.anyDomain ? { anyDomain: true } : {}) });
}
export function sandboxDestination(rules: SandboxNetworkRules, hostname: string, port: number): string {
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (deniedDomain(rules.deniedDomains, host) || rules.anyDomain && isIP(host)) throw new Error("Destinazione vietata dalle regole della sandbox");
  if (!rules.allowedPorts?.includes(port) || !rules.anyDomain && !rules.allowedDomains.some(pattern => pattern === host || pattern.startsWith("*.") && host.endsWith(pattern.slice(1)) && host !== pattern.slice(2))) throw new Error("Destinazione negata dalla policy di rete sandbox");
  return host;
}
export function publicSandboxAddress(address: string): boolean {
  if (isIP(address) === 4) {
    const [a, b, c] = address.split(".").map(Number) as [number, number, number, number];
    return !(a === 0 || a === 10 || a === 127 || a >= 224 || a === 100 && b >= 64 && b <= 127 || a === 169 && b === 254 || a === 172 && b >= 16 && b <= 31 || a === 192 && (b === 0 || b === 168 || b === 88 && c === 99) || a === 198 && (b === 18 || b === 19 || b === 51 && c === 100) || a === 203 && b === 0 && c === 113);
  }
  if (isIP(address) !== 6) return false;
  const first = Number.parseInt(address.split(":")[0]!, 16), second = Number.parseInt(address.split(":")[1] || "0", 16);
  return first >= 0x2000 && first <= 0x3fff && first !== 0x2002 && !(first === 0x2001 && (second <= 0x1ff || second === 0xdb8));
}

const CLOUD_CREDENTIALS = new Set(["169.254.169.254", "169.254.170.2", "169.254.170.23", "100.100.100.200", "fd00:ec2::254", "fd00:ec2::23"]);
function cloudCredentials(address: string): boolean {
  const text = address.toLowerCase(), mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(text);
  const plain = mapped ? [mapped[1]!, mapped[2]!].flatMap(part => { const value = Number.parseInt(part, 16); return [value >> 8, value & 255]; }).join(".") : text.replace(/^::ffff:/, "");
  return CLOUD_CREDENTIALS.has(plain);
}

type AddressLookup = (host: string) => Promise<readonly { address: string; family: number }[]>;

export async function resolveSandboxNetworkAddresses(rules: SandboxNetworkRules, hostname: string, port: number,
  lookup: AddressLookup = host => dnsLookup(host, { all: true }), signal?: AbortSignal): Promise<readonly string[]> {
  const host = sandboxDestination(rules, hostname, port); signal?.throwIfAborted();
  const addresses = isIP(host) ? [{ address: host, family: isIP(host) }] : await lookup(host);
  signal?.throwIfAborted();
  if (!addresses.length || addresses.length > 32 || addresses.some(row => !isIP(row.address) || cloudCredentials(row.address) || deniedDomain(rules.deniedDomains, row.address) || !rules.allowPrivateNetwork && !publicSandboxAddress(row.address))) throw new Error("Indirizzo di rete sandbox non consentito");
  return addresses.map(row => row.address);
}

export async function resolveSandboxNetworkAddress(rules: SandboxNetworkRules, hostname: string, port: number, lookup?: AddressLookup, signal?: AbortSignal): Promise<string> {
  return (await resolveSandboxNetworkAddresses(rules, hostname, port, lookup, signal))[0]!;
}
