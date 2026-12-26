import { spawn } from "node:child_process";
import { internalEnvironment } from "../core/internal-env.js";

export interface GitBytes { readonly code: number; readonly stdout: Buffer; readonly stderr: string }

export function gitBytes(cwd: string, args: readonly string[], input?: string, signal?: AbortSignal): Promise<GitBytes> {
  return new Promise((resolve, reject) => {
    const child = spawn("git", ["-c", "core.fsmonitor=false", "-c", "submodule.recurse=false", ...args], {
      cwd, windowsHide: true, env: internalEnvironment(process.env, { GIT_LITERAL_PATHSPECS: "1" }), ...(signal ? { signal } : {}) });
    const out: Buffer[] = [], err: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => { out.push(chunk); });
    child.stderr.on("data", (chunk: Buffer) => { err.push(chunk); });
    child.stdin.on("error", () => {});
    child.on("error", reject);
    child.on("close", code => resolve({ code: code ?? -1, stdout: Buffer.concat(out), stderr: Buffer.concat(err).toString("utf8").trim() }));
    child.stdin.end(input ?? "");
  });
}

export async function gitOutput(cwd: string, args: readonly string[], input?: string, signal?: AbortSignal): Promise<Buffer> {
  const result = await gitBytes(cwd, args, input, signal);
  if (result.code !== 0) throw new Error(`git ${args[0]}: ${result.stderr.slice(0, 360) || result.code}`);
  return result.stdout;
}

export async function gitLine(cwd: string, args: readonly string[], signal?: AbortSignal): Promise<string> {
  return (await gitOutput(cwd, args, undefined, signal)).toString("utf8").replace(/\r?\n$/, "");
}
