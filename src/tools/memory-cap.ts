import { execFile } from "node:child_process";
import { readConfigObject } from "../core/config-storage.js";
import { globalConfigPath } from "../core/global-config-file.js";

export const MIN_COMMAND_MEMORY_MB = 128;
const MAX_COMMAND_MEMORY_MB = 4_194_304;
const PROBE_TIMEOUT_MS = 3_000;
const PROBE = 'IFS=: read -r _ _ path < /proc/self/cgroup && cat "/sys/fs/cgroup$path/memory.max"';

export interface MemoryLaunch { readonly command: string; readonly args: readonly string[]; readonly limitMb?: number; readonly warning?: string }
export type MemoryProbe = (command: string, args: readonly string[], env: NodeJS.ProcessEnv) => Promise<string>;

const unavailable = new Set<string>();
const warned = new Set<string>();

export function commandMemoryMb(env: NodeJS.ProcessEnv): number {
  const forced = env["TALOS_COMMAND_MEMORY_MB"]?.trim(), path = globalConfigPath(env);
  let value: unknown = forced;
  if (!forced) try { value = path === null ? 0 : readConfigObject(path)["commandMemoryMb"]; } catch { value = 0; }
  const mb = Math.floor(Number(value ?? 0));
  return Number.isFinite(mb) && mb > 0 ? Math.min(MAX_COMMAND_MEMORY_MB, Math.max(MIN_COMMAND_MEMORY_MB, mb)) : 0;
}

const runProbe: MemoryProbe = (command, args, env) => new Promise((resolve, reject) => {
  execFile(command, [...args], { env, timeout: PROBE_TIMEOUT_MS, killSignal: "SIGKILL", windowsHide: true }, (error, stdout) => error ? reject(error) : resolve(stdout));
});

const scopeArgs = (mb: number): readonly string[] =>
  ["--user", "--scope", "--collect", "--quiet", "-p", `MemoryMax=${mb}M`, "-p", "MemorySwapMax=0", "-p", "OOMPolicy=continue", "--"];

export async function capMemory(command: string, args: readonly string[], options: {
  readonly mb: number;
  readonly env: NodeJS.ProcessEnv;
  readonly sessionId?: string;
  readonly platform?: NodeJS.Platform;
  readonly probe?: MemoryProbe;
}): Promise<MemoryLaunch> {
  const { mb, env, platform = process.platform, probe = runProbe } = options;
  if (!mb) return { command, args };
  const channel = `${env["DBUS_SESSION_BUS_ADDRESS"] ?? ""}|${env["XDG_RUNTIME_DIR"] ?? ""}|${env["PATH"] ?? ""}`, session = options.sessionId ?? "";
  if (platform === "linux" && !unavailable.has(channel)) {
    const found = await probe("systemd-run", [...scopeArgs(mb), "/bin/sh", "-c", PROBE], env).catch(() => "");
    if (Number(found.trim()) === mb * 1024 * 1024) return { command: "systemd-run", args: [...scopeArgs(mb), command, ...args], limitMb: mb };
    unavailable.add(channel);
  }
  if (warned.has(session)) return { command, args };
  warned.add(session);
  return { command, args, warning: `tetto di memoria di ${mb} MB non applicato: serve Linux con systemd e cgroup v2 per l'utente. I comandi partono senza tetto` };
}

export function memoryNote(launch: MemoryLaunch | undefined, code: number | null, signal: string | null): string {
  if (launch?.warning) return `\n[${launch.warning}]`;
  return launch?.limitMb && (code === 137 || signal === "SIGKILL")
    ? `\n[processo chiuso dal sistema: probabilmente ha superato il tetto di memoria di ${launch.limitMb} MB (commandMemoryMb)]` : "";
}
