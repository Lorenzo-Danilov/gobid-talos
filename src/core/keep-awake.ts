import { spawn, type ChildProcess } from "node:child_process";
import { KEEP_AWAKE, switchEnabled } from "./saved-switch.js";

export interface AwakeCommand { readonly command: string; readonly args: readonly string[] }
export type StartAwake = (env: NodeJS.ProcessEnv) => Promise<ChildProcess | undefined>;

export const AWAKE_DELAY_MS = 10_000;
const WINDOWS_SCRIPT = `$k = Add-Type -Name Power -Namespace Talos -PassThru -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint flags);'
[void]$k::SetThreadExecutionState([uint32]2147483649)
[void][Console]::In.ReadLine()`;

export function awakeCommand(platform: NodeJS.Platform, powershell?: string): AwakeCommand | undefined {
  if (powershell) return { command: powershell, args: ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(WINDOWS_SCRIPT, "utf16le").toString("base64")] };
  if (platform === "darwin") return { command: "caffeinate", args: ["-i", "-w", String(process.pid)] };
  if (platform === "linux") return { command: "systemd-inhibit", args: ["--what=idle", "--who=Talos", "--why=Talos is working", "--mode=block", "cat"] };
  return undefined;
}

const startAwake: StartAwake = async env => {
  const { isWsl, wslPowerShellPath } = await import("../tools/computer-wsl.js");
  const powershell = process.platform === "win32" ? "powershell.exe" : isWsl(env) ? wslPowerShellPath(env) : undefined;
  const spec = awakeCommand(process.platform, powershell);
  if (!spec) return undefined;
  const child = spawn(spec.command, [...spec.args], { stdio: ["pipe", "ignore", "ignore"], windowsHide: true });
  child.on("error", () => {}); child.stdin.on("error", () => {});
  child.unref(); (child.stdin as unknown as { unref?(): void }).unref?.();
  return child;
};

export class AwakeLock {
  private holders = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private child: ChildProcess | undefined;
  constructor(private readonly start: StartAwake = startAwake, private readonly delayMs = AWAKE_DELAY_MS) {}

  hold(env: NodeJS.ProcessEnv): () => void {
    if (!switchEnabled(env, KEEP_AWAKE)) return () => {};
    if (this.holders++ === 0) {
      this.timer = setTimeout(() => { void this.start(env).then(child => { if (this.holders) this.child = child; else this.stop(child); }, () => {}); }, this.delayMs);
      this.timer.unref?.();
    }
    let held = true;
    return () => {
      if (!held) return;
      held = false;
      if (--this.holders) return;
      clearTimeout(this.timer); this.stop(this.child); this.child = undefined;
    };
  }

  private stop(child: ChildProcess | undefined): void {
    child?.stdin?.end();
    child?.kill();
  }
}

export const awakeLock = new AwakeLock();
