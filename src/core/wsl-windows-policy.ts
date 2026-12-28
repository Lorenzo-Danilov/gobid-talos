import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { readConfigObject } from "./config-storage.js";
import type { RegistryPolicy } from "./registry-policy.js";
import { replaceTextFile } from "./replace-file.js";
import { isRecord } from "./values.js";

const FRESH_MS = 60 * 60_000, RETRY_MS = 5 * 60_000;
const WINDOWS_VARIABLES = { SystemRoot: "C:\\Windows", windir: "C:\\Windows", SystemDrive: "C:", ProgramData: "C:\\ProgramData", ALLUSERSPROFILE: "C:\\ProgramData", ProgramFiles: "C:\\Program Files" };

export interface WindowsPolicyAnswer { readonly policy: RegistryPolicy | undefined; readonly warning?: string }
interface Remembered { readonly checkedAt: number; readonly failedAt?: number; readonly reason?: string; readonly policy?: RegistryPolicy }

export function insideWsl(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): boolean {
  return platform === "linux" && Boolean(env["WSL_DISTRO_NAME"] || existsSync("/proc/sys/fs/binfmt_misc/WSLInterop") || existsSync("/run/WSL"));
}

let mount: string | undefined;
export const windowsMount = (): string => mount ??= configuredMount();

function configuredMount(): string {
  try {
    const root = /^\s*root\s*=\s*"?([^"\s#]+)"?/m.exec(readFileSync("/etc/wsl.conf", "utf8"))?.[1];
    return root?.startsWith("/") ? root.replace(/\/+$/, "") : "/mnt";
  } catch { return "/mnt"; }
}

export const windowsManagedFile = (): string => join(windowsMount(), "c", "ProgramData", "Talos", "managed.json");

export function wslPath(path: string, mount = windowsMount()): string {
  const drive = /^([a-z]):[\\/](.*)$/i.exec(path);
  if (!drive) throw new Error("percorso Windows non raggiungibile da WSL: " + path);
  return join(mount, drive[1]!.toLowerCase(), drive[2]!.replaceAll("\\", "/"));
}

export const windowsVariables = (): NodeJS.ProcessEnv => ({ ...WINDOWS_VARIABLES });
export const rememberedPolicyFile = (): string => join(homedir(), ".talos", "windows-policy.json");

function remembered(file: string): Remembered | undefined {
  try {
    const saved = readConfigObject(file), policy = saved["policy"];
    if (typeof saved["checkedAt"] !== "number" || policy !== undefined && !(isRecord(policy) && ["ready", "unreadable"].includes(String(policy["state"])) && typeof policy["source"] === "string" && (policy["state"] !== "ready" || isRecord(policy["settings"])))) return undefined;
    return saved as unknown as Remembered;
  } catch { return undefined; }
}

function save(file: string, record: Remembered): void {
  try { mkdirSync(dirname(file), { recursive: true, mode: 0o700 }); replaceTextFile(file, JSON.stringify(record) + "\n", 0o600); } catch { }
}

export function windowsPolicyFromWsl(read: () => RegistryPolicy | undefined, now: number, file = rememberedPolicyFile()): WindowsPolicyAnswer {
  const known = remembered(file);
  const kept = (reason: string): WindowsPolicyAnswer => ({ policy: known?.policy, warning: known?.checkedAt
    ? `Windows non risponde (${reason}): valgono le regole aziendali lette l'ultima volta, il ${new Date(known.checkedAt).toISOString().slice(0, 10)}`
    : `Windows non risponde (${reason}): non so se ci sono regole aziendali nel registro di Windows` });
  if (known && !known.failedAt && now >= known.checkedAt && now - known.checkedAt < FRESH_MS) return { policy: known.policy };
  if (known?.failedAt && now >= known.failedAt && now - known.failedAt < RETRY_MS) return kept(known.reason ?? "reg.exe");
  const answer = read();
  if (answer?.state === "unknown") {
    save(file, { checkedAt: known?.checkedAt ?? 0, failedAt: now, reason: answer.reason, ...(known?.policy ? { policy: known.policy } : {}) });
    return kept(answer.reason);
  }
  save(file, { checkedAt: now, ...(answer ? { policy: answer } : {}) });
  return { policy: answer };
}
