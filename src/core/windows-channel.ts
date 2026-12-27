import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { isWsl, wslPowerShellPath } from "../tools/computer-wsl.js";
import { isReadonlyEnvironment } from "./runtime-environment.js";

const CHANNELS_DIR = "/run/WSL";
const ANSWER_MS = 1_500;
const TRUST_MS = 60_000;

export interface WindowsChannelTools {
  readonly answers: (channel: string) => Promise<boolean>;
  readonly channels: () => Promise<readonly string[]>;
  readonly now?: () => number;
}

export class WindowsChannel {
  private checkedAt?: number;
  private pending?: Promise<boolean>;
  constructor(private readonly env: NodeJS.ProcessEnv, private readonly tools: WindowsChannelTools) {}

  private now(): number { return (this.tools.now ?? Date.now)(); }

  async ready(env: NodeJS.ProcessEnv = this.env): Promise<boolean> {
    const trusted = this.checkedAt !== undefined && this.now() - this.checkedAt < TRUST_MS;
    if (!trusted && !await (this.pending ??= this.choose().finally(() => { this.pending = undefined; }))) return false;
    const channel = this.env["WSL_INTEROP"];
    if (channel && env["WSL_INTEROP"] !== channel && !isReadonlyEnvironment(env)) env["WSL_INTEROP"] = channel;
    return true;
  }

  private async choose(): Promise<boolean> {
    const current = this.env["WSL_INTEROP"];
    if (!current || !await this.tools.answers(current)) {
      const others = (await this.tools.channels()).filter(channel => channel !== current);
      const alive = await Promise.any(others.map(async channel => {
        if (!await this.tools.answers(channel)) throw new Error(channel);
        return channel;
      })).catch(() => undefined);
      if (!alive) return false;
      this.env["WSL_INTEROP"] = alive;
    }
    this.checkedAt = this.now();
    return true;
  }
}

function answersWithin(command: string, channel: string, env: NodeJS.ProcessEnv): Promise<boolean> {
  return new Promise(resolve => {
    const child = spawn(command, ["/d", "/c", "exit 0"], { cwd: dirname(command), env: { ...env, WSL_INTEROP: channel }, stdio: "ignore" });
    const finish = (alive: boolean): void => { clearTimeout(timer); resolve(alive); };
    const timer = setTimeout(() => { child.kill(); finish(false); }, ANSWER_MS);
    child.once("error", () => finish(false));
    child.once("close", code => finish(code === 0));
  });
}

async function openChannels(): Promise<readonly string[]> {
  const names = await readdir(CHANNELS_DIR).catch(() => []);
  return names.filter(name => /^\d+_interop$/.test(name)).map(name => join(CHANNELS_DIR, name));
}

let shared: WindowsChannel | undefined;

export function windowsChannelReady(env: NodeJS.ProcessEnv = process.env): Promise<boolean> {
  if (!isWsl(env)) return Promise.resolve(true);
  const powershell = wslPowerShellPath(env), command = powershell && join(dirname(powershell), "..", "..", "cmd.exe");
  if (!command || !existsSync(command)) return Promise.resolve(false);
  shared ??= new WindowsChannel(process.env, { answers: channel => answersWithin(command, channel, process.env), channels: openChannels });
  return shared.ready(env);
}
