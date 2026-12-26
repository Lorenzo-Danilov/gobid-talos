import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { internalEnvironment } from "./internal-env.js";
import { gitlabForge } from "./merge-requests.js";
import { githubForge, type Forge } from "./pull-requests.js";

export type RunGit = (args: readonly string[], cwd: string) => Promise<string>;
const GIT_TIMEOUT_MS = 10_000;
const runGit: RunGit = async (args, cwd) => (await promisify(execFile)("git", [...args], { cwd, timeout: GIT_TIMEOUT_MS, windowsHide: true, env: internalEnvironment() })).stdout;

export function remoteHost(remote: string): string {
  const written = remote.trim();
  try { if (/^[a-z][a-z0-9+.-]*:\/\//i.test(written)) return new URL(written).hostname.toLowerCase(); } catch { return ""; }
  return /^(?:[^@/\s]+@)?([^:/\s]+):/.exec(written)?.[1]?.toLowerCase() ?? "";
}

function chosenHost(value: string | undefined): string {
  const written = value?.trim() ?? "";
  return remoteHost(written.includes("://") ? written : `https://${written}`);
}

export async function forgeOf(cwd: string, env: NodeJS.ProcessEnv = process.env, git: RunGit = runGit): Promise<Forge["id"]> {
  const read = (...args: string[]): Promise<string> => git(args, cwd).then(output => output.trim(), () => "");
  const branch = await read("branch", "--show-current"), tracked = branch ? await read("config", "--get", `branch.${branch}.remote`) : "";
  const name = tracked && tracked !== "." ? tracked : "origin", host = remoteHost(await read("remote", "get-url", name));
  if (host === "github.com" || host && host === chosenHost(env["GH_HOST"])) return "github";
  if (/(?:^|[.-])gitlab(?:[.-]|$)/.test(host) || host && [env["GITLAB_HOST"], env["GL_HOST"]].some(value => host === chosenHost(value))) return "gitlab";
  const root = await read("rev-parse", "--show-toplevel");
  return root && existsSync(join(root, ".gitlab-ci.yml")) && !existsSync(join(root, ".github")) ? "gitlab" : "github";
}

export async function repositoryForge(cwd: string): Promise<Forge> {
  return await forgeOf(cwd) === "gitlab" ? gitlabForge() : githubForge();
}
