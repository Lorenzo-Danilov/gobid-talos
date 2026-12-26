import { spawn } from "node:child_process";
import { prepareSandboxProcess } from "../core/sandbox-network.js";
import type { ToolContext } from "../core/types.js";
import { shellEnvironment } from "./shell-env.js";
import { unattendedEnvironment } from "./unattended-env.js";

export async function checkExitCode({ shell, args }: { readonly shell: string; readonly args: readonly string[] }, ctx: ToolContext): Promise<number> {
  ctx.signal.throwIfAborted();
  const sandbox = await prepareSandboxProcess(shell, args, ctx);
  return new Promise<number>((resolve) => {
    const onAbort = (): void => { try { child.kill(); } catch { } };
    const done = (code: number): void => { ctx.signal.removeEventListener("abort", onAbort); sandbox.cleanup(); resolve(code); };
    const child = spawn(sandbox.command, [...sandbox.args], {
      cwd: ctx.cwd, windowsHide: true, env: unattendedEnvironment(shellEnvironment(sandbox.env)),
      stdio: ["ignore", "ignore", "ignore", ...sandbox.extraFds],
    });
    ctx.signal.addEventListener("abort", onAbort, { once: true });
    child.on("error", () => done(1));
    child.on("exit", (code) => done(code ?? 1));
    if (ctx.signal.aborted) onAbort();
  });
}
