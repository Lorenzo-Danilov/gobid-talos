import { spawn } from "node:child_process";

export interface UpdateCommand {
  readonly command: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  readonly timeoutMs?: number;
  readonly inherit?: boolean;
}

export type UpdateRunner = (command: UpdateCommand) => Promise<string>;

export const runUpdateCommand: UpdateRunner = (command) => new Promise((resolve, reject) => {
  const child = spawn(command.command, [...command.args], {
    cwd: command.cwd, env: command.env, shell: false, windowsHide: true,
    stdio: command.inherit ? "inherit" : ["ignore", "pipe", "pipe"],
    timeout: command.timeoutMs,
  });
  let output = "";
  let failed = false;
  const collect = (data: Buffer): void => {
    output += data.toString();
    if (output.length > 2_000_000) {
      failed = true;
      child.kill();
      reject(new Error("Command output exceeded limit"));
    }
  };
  child.stdout?.on("data", collect);
  child.stderr?.resume();
  child.on("error", reject);
  child.on("close", (code, signal) => {
    if (failed) return;
    if (code === 0 && !signal) resolve(output.trim());
    else reject(new Error(`${command.command} exited with ${signal ?? code}`));
  });
});
