import { FORMER_POLICY_VENDOR } from "./former-names.js";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join, win32 } from "node:path";
import { readConfigObject } from "./config-storage.js";
import type { PermissionRules } from "./permission-rules.js";
import { insideWsl, rememberedPolicyFile, windowsMount, windowsPolicyFromWsl, windowsVariables, wslPath } from "./wsl-windows-policy.js";

export type RegistryAnswer =
  | { readonly kind: "key"; readonly keys: readonly string[]; readonly values: ReadonlyMap<string, { readonly type: string; readonly data: string }> }
  | { readonly kind: "refused" }
  | { readonly kind: "failed"; readonly reason: string };
export type RegistryReader = (key: string) => RegistryAnswer;
export type RegistryPolicy =
  | { readonly state: "ready"; readonly source: string; readonly settings: Readonly<Record<string, unknown>> }
  | { readonly state: "unreadable"; readonly source: string; readonly reason: string }
  | { readonly state: "unknown"; readonly source: string; readonly reason: string };

const HIVES = ["HKLM", "HKCU"] as const;
const BASE = "SOFTWARE\\Policies", VENDORS = ["Danilov", FORMER_POLICY_VENDOR] as const, PRODUCT = "Talos";
const CACHE_MS = 60_000, READ_TIMEOUT_MS = 5_000;
const VALUE_LINE = /^ {4}(.+?) {4}(REG_[A-Z_]+)(?: {4}(.*))?$/;

export function parseRegistryQuery(output: string, key: string): RegistryAnswer {
  const keys: string[] = [], values = new Map<string, { type: string; data: string }>();
  for (const line of output.split(/\r?\n/)) {
    const value = VALUE_LINE.exec(line);
    if (value) { values.set(value[1]!.toLowerCase(), { type: value[2]!, data: value[3] ?? "" }); continue; }
    const name = /^HKEY_[A-Z_]+\\(.+)$/i.exec(line.trim())?.[1];
    if (name && name.toLowerCase() !== key.slice(key.indexOf("\\") + 1).toLowerCase()) keys.push(name.slice(name.lastIndexOf("\\") + 1));
  }
  return { kind: "key", keys, values };
}

export function registryCommand(env: NodeJS.ProcessEnv, exists: (path: string) => boolean = existsSync): string {
  const usual = "C:\\Windows\\System32\\reg.exe";
  return exists(usual) ? usual : win32.join(env["SystemRoot"] || "C:\\Windows", "System32", "reg.exe");
}

function regExe(key: string, command = registryCommand(process.env)): RegistryAnswer {
  try {
    return parseRegistryQuery(execFileSync(command, ["query", key], { encoding: "utf8", windowsHide: true, timeout: READ_TIMEOUT_MS, stdio: ["ignore", "pipe", "ignore"] }), key);
  } catch (error) {
    return (error as { status?: number | null }).status === 1 ? { kind: "refused" } : { kind: "failed", reason: (error as NodeJS.ErrnoException).code ?? "reg.exe" };
  }
}

const lists = (answer: RegistryAnswer, name: string): boolean => answer.kind === "key" && answer.keys.some(key => key.toLowerCase() === name.toLowerCase());

function settingsOf(answer: Extract<RegistryAnswer, { kind: "key" }>, source: string, env: NodeJS.ProcessEnv, locate: (path: string) => string): RegistryPolicy | undefined {
  const inline = answer.values.get("settings"), file = answer.values.get("settingsfile"), chosen = inline ?? file;
  if (!chosen) return answer.values.size ? { state: "unreadable", source, reason: "mancano i valori Settings o SettingsFile" } : undefined;
  if (!["REG_SZ", "REG_EXPAND_SZ"].includes(chosen.type)) return { state: "unreadable", source, reason: "tipo di valore non ammesso: " + chosen.type };
  try {
    const expanded = chosen.type === "REG_EXPAND_SZ" ? chosen.data.replace(/%([^%]+)%/g, (match, name: string) => Object.entries(env).find(([key]) => key.toLowerCase() === name.toLowerCase())?.[1] ?? match) : chosen.data;
    const settings: unknown = inline ? JSON.parse(chosen.data) : readConfigObject(locate(expanded.trim()));
    if (!settings || typeof settings !== "object" || Array.isArray(settings) || !inline && !Object.keys(settings).length) throw new Error("serve un oggetto JSON non vuoto");
    return { state: "ready", source, settings: settings as Record<string, unknown> };
  } catch (error) { return { state: "unreadable", source, reason: error instanceof SyntaxError ? "JSON non valido" : (error as Error).message }; }
}

export function readRegistryPolicy(read: RegistryReader, env: NodeJS.ProcessEnv = {}, locate: (path: string) => string = path => path): RegistryPolicy | undefined {
  for (const hive of HIVES) {
    const root = read(hive + "\\" + BASE);
    if (root.kind === "failed" || root.kind === "refused" && hive === "HKLM") return { state: "unknown", source: [hive, BASE, VENDORS[0], PRODUCT].join("\\"), reason: root.kind === "failed" ? root.reason : "chiave dei criteri non leggibile" };
    for (const name of VENDORS) {
      if (!lists(root, name)) continue;
      const source = [hive, BASE, name, PRODUCT].join("\\"), vendor = read([hive, BASE, name].join("\\"));
      if (vendor.kind !== "key") return { state: "unreadable", source, reason: "accesso negato" };
      if (!lists(vendor, PRODUCT)) continue;
      const product = read(source);
      if (product.kind !== "key") return { state: "unreadable", source, reason: "accesso negato" };
      const policy = settingsOf(product, source, env, locate);
      if (policy) return policy;
    }
  }
  return undefined;
}

interface ReaderSetup { readonly platform: NodeJS.Platform; readonly read: RegistryReader; readonly now: () => number; readonly wsl: boolean; readonly remembered: string }
const WSL = insideWsl();
const SYSTEM: ReaderSetup = { platform: process.platform, read: WSL ? key => regExe(key, join(windowsMount(), "c", "Windows", "System32", "reg.exe")) : key => regExe(key), now: Date.now, wsl: WSL, remembered: rememberedPolicyFile() };
let setup = SYSTEM, cached: { readonly at: number; readonly policy: RegistryPolicy | undefined; readonly warning?: string } | undefined;

export function useRegistryReader(next: Partial<ReaderSetup>): () => void {
  setup = { ...SYSTEM, wsl: false, ...next }; cached = undefined;
  return () => { setup = SYSTEM; cached = undefined; };
}

export function registryPolicy(env: NodeJS.ProcessEnv): RegistryPolicy | undefined {
  if (setup.platform !== "win32" && !setup.wsl) return undefined;
  if (!cached || setup.now() - cached.at >= CACHE_MS) cached = { at: setup.now(), ...(setup.wsl
    ? windowsPolicyFromWsl(() => readRegistryPolicy(setup.read, windowsVariables(), wslPath), setup.now(), setup.remembered) : { policy: readRegistryPolicy(setup.read, env) }) };
  return cached.policy;
}

export function windowsPolicyWarning(env: NodeJS.ProcessEnv): string | undefined {
  registryPolicy(env);
  return cached?.warning;
}

type Normalize = (value: unknown) => PermissionRules;

export function registryRules(env: NodeJS.ProcessEnv, normalize: Normalize): PermissionRules | undefined {
  const policy = registryPolicy(env);
  if (!policy) return undefined;
  if (policy.state === "ready") { try { return normalize(policy.settings["permissions"] ?? policy.settings); } catch { return { allow: [], ask: [], deny: ["*"] }; } }
  return policy.state === "unreadable" ? { allow: [], ask: [], deny: ["*"] } : { allow: [], ask: ["*"], deny: [] };
}

export function registryPolicyProblem(env: NodeJS.ProcessEnv, normalize: Normalize): string | undefined {
  const policy = registryPolicy(env), warning = windowsPolicyWarning(env);
  if (!policy || warning && policy.state === "ready") return warning;
  if (policy.state === "unknown") return `criteri di gruppo non controllabili (${policy.reason}): Talos chiede conferma per ogni azione`;
  let reason = policy.state === "unreadable" ? policy.reason : "";
  if (policy.state === "ready") { try { normalize(policy.settings["permissions"] ?? policy.settings); } catch (error) { reason = (error as Error).message; } }
  return reason ? `criteri di gruppo in ${policy.source} non utilizzabili (${reason}): Talos blocca ogni azione finche' l'amministratore non li corregge` : undefined;
}
