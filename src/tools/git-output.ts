import { execFile } from "node:child_process";
import { internalEnvironment } from "../core/internal-env.js";

const GIT_TIMEOUT_MS = 2_000;
const MAX_OUTPUT_BYTES = 8 * 1024 * 1024;

export function gitOutput(cwd: string, args: readonly string[]): Promise<string | undefined> {
  return new Promise((resolve) => {
    execFile("git", [...args], { cwd, timeout: GIT_TIMEOUT_MS, maxBuffer: MAX_OUTPUT_BYTES, windowsHide: true,
      env: internalEnvironment(process.env, { GIT_OPTIONAL_LOCKS: "0" }) },
      (error, stdout) => resolve(error ? undefined : stdout));
  });
}
