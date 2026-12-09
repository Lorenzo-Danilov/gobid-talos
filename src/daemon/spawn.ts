import { spawn } from "node:child_process";
import { closeSync, openSync } from "node:fs";
import { connect, type Socket } from "node:net";
import { dirname, join } from "node:path";

export interface SelfCommand {
  readonly command: string;
  readonly args: readonly string[];
}

export const AGENT_DAEMON_FLAG = "--agent-daemon";

export function selfCommand(
  script: string | undefined = process.argv[1],
  execPath: string = process.execPath,
  execArgv: readonly string[] = process.execArgv,
): SelfCommand {
  if (!script || /\$bunfs|~BUN/.test(script)) return { command: execPath, args: [AGENT_DAEMON_FLAG] };
  return { command: execPath, args: [...execArgv, script, AGENT_DAEMON_FLAG] };
}

export function spawnAgentDaemon(socketPath: string, env: NodeJS.ProcessEnv, command: SelfCommand = selfCommand()): void {
  const platformLog = process.platform === "win32" ? undefined : join(dirname(socketPath), "agent.log");
  const log = platformLog ? openSync(platformLog, "a", 0o600) : "ignore";
  try {
    spawn(command.command, [...command.args], { detached: true, windowsHide: true, env, stdio: ["ignore", log, log] }).unref();
  } finally {
    if (typeof log === "number") closeSync(log);
  }
}

export function connectSocket(path: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = connect(path);
    socket.once("connect", () => { socket.off("error", reject); resolve(socket); });
    socket.once("error", reject);
  });
}

function absent(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  return code === "ENOENT" || code === "ECONNREFUSED";
}

export interface ConnectAgentOptions {
  readonly spawn: () => void;
  readonly onSpawn?: () => void;
  readonly timeoutMs?: number;
  readonly intervalMs?: number;
  readonly connect?: (path: string) => Promise<Socket>;
}

export async function connectAgent(path: string, options: ConnectAgentOptions): Promise<Socket> {
  const attempt = options.connect ?? connectSocket;
  try {
    return await attempt(path);
  } catch (error) {
    if (!absent(error)) throw error;
  }
  options.onSpawn?.();
  options.spawn();
  const deadline = Date.now() + (options.timeoutMs ?? 15_000);
  let last: unknown;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, options.intervalMs ?? 25));
    try {
      return await attempt(path);
    } catch (error) {
      if (!absent(error)) throw error;
      last = error;
    }
  }
  throw last instanceof Error ? last : new Error(String(last));
}
