import { spawnSync } from "node:child_process";
import { win32 } from "node:path";
import { WINDOWS_CREDENTIAL_SCRIPT } from "./windows-credential.js";
export type NativeSecretAction = "read" | "write" | "delete";
export interface NativeSecretInvocation { readonly command: string; readonly args: readonly string[]; readonly input?: string }
export function nativeSecretInvocation(platform: "darwin" | "win32", env: NodeJS.ProcessEnv, scope: string, name: string, action: NativeSecretAction, values?: Record<string, string>): NativeSecretInvocation {
  if (!/^[a-f0-9]{20}$/.test(scope) || !/^[a-z0-9][a-z0-9_-]{0,100}$/.test(name)) throw new Error("Identità del portachiavi non valida");
  const json = JSON.stringify(values ?? {});
  if (action === "write" && Buffer.byteLength(json, "utf8") > 2560) throw new Error("Configurazione segreta oltre 2560 byte: usa un helper esplicito per valori più grandi");
  const payload = Buffer.from(json, "utf8").toString("base64");
  if (platform === "win32") return { command: win32.join(env["SystemRoot"] ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
    args: ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(WINDOWS_CREDENTIAL_SCRIPT, "utf16le").toString("base64")], input: JSON.stringify({ action, target: `GobidGroup.Talos.Plugin.v1/${scope}/${name}`, ...(action === "write" ? { payload } : {}) }) };
  const service = "it.gobidgroup.talos.plugins.v1." + scope;
  if (action === "write") return { command: "/usr/bin/security", args: ["-i", "-q"], input: `add-generic-password -U -a ${name} -s ${service} -w talos-json-v1:${payload}\n` };
  return { command: "/usr/bin/security", args: [action === "read" ? "find-generic-password" : "delete-generic-password", "-a", name, "-s", service, ...(action === "read" ? ["-w"] : [])] };
}
export function nativePluginSecret(platform: "darwin" | "win32", env: NodeJS.ProcessEnv, scope: string, name: string, action: NativeSecretAction, values?: Record<string, string>, run: typeof spawnSync = spawnSync): Record<string, string> {
  const invocation = nativeSecretInvocation(platform, env, scope, name, action, values);
  const result = run(invocation.command, [...invocation.args], { env, input: invocation.input, encoding: "utf8", shell: false, windowsHide: true, timeout: 10000, maxBuffer: 128000 });
  if (result.error || result.status !== 0) {
    if (!result.error && platform === "darwin" && action !== "write" && /item could not be found|errSecItemNotFound|-25300/i.test(String(result.stderr))) return {};
    throw new Error("Portachiavi nativo non disponibile o accesso rifiutato; nessun ripiego al file");
  }
  if (action !== "read" || !String(result.stdout).trim()) return {};
  const raw = String(result.stdout).trim(), encoded = platform === "darwin" ? raw.startsWith("talos-json-v1:") ? raw.slice(14) : "!invalid" : raw;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) throw new Error("Risposta del portachiavi nativo non valida");
  const data: unknown = JSON.parse(Buffer.from(encoded, "base64").toString("utf8"));
  if (!data || typeof data !== "object" || Array.isArray(data) || Object.values(data).some(value => typeof value !== "string")) throw new Error("Valori del portachiavi nativo non validi");
  return data as Record<string, string>;
}
