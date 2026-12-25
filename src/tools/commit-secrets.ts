import { execFile } from "node:child_process";
import { secretFileKind } from "../core/secrets.js";
import { internalEnvironment } from "../core/internal-env.js";


const GIT_TIMEOUT_MS = 2_000;
const GIT_STAGING = /\bgit\s+(?:-[Cc]\s+\S+\s+|--(?:git-dir|work-tree|namespace)[=\s]\S+\s+|-[^\s]+\s+)*(add|commit)\b/i;

export function commitSecretCheckEnabled(env: NodeJS.ProcessEnv): boolean {
  return !/^(0|off|false|no)$/i.test((env["TALOS_COMMIT_SECRET_CHECK"] ?? "").trim());
}

export function gitStagingCommand(command: string): "add" | "commit" | undefined {
  let found: "add" | "commit" | undefined;
  for (const match of command.matchAll(new RegExp(GIT_STAGING, "gi"))) {
    const verb = match[1]!.toLowerCase() as "add" | "commit";
    if (verb === "commit" || !found) found = verb;
  }
  return found;
}

function gitStdout(cwd: string, args: readonly string[]): Promise<string | undefined> {
  return new Promise((resolve) => {
    execFile("git", [...args], { cwd, timeout: GIT_TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024, windowsHide: true,
      env: internalEnvironment(process.env, { GIT_OPTIONAL_LOCKS: "0" }) }, (error, stdout) => resolve(error ? undefined : stdout));
  });
}

export function secretPaths(paths: readonly string[]): string[] {
  return paths.filter((path) => secretFileKind(path) !== null);
}

export async function stagedSecretFiles(cwd: string, verb: "add" | "commit"): Promise<string[]> {
  const args = verb === "commit"
    ? ["diff-tree", "--no-commit-id", "--name-only", "-r", "--diff-filter=AM", "-z", "HEAD"]
    : ["diff", "--cached", "--name-only", "--diff-filter=AM", "-z"];
  const raw = await gitStdout(cwd, args);
  if (!raw) return [];
  return secretPaths(raw.split("\0").filter(Boolean));
}

export function commitSecretNote(verb: "add" | "commit", paths: readonly string[]): string {
  if (!paths.length) return "";
  const list = paths.slice(0, 10).join(", ") + (paths.length > 10 ? ` e altri ${paths.length - 10}` : "");
  return verb === "commit"
    ? `\n[ATTENZIONE: l'ultimo commit contiene file che di solito hanno segreti: ${list}. Non fare push: toglili (git rm --cached FILE, aggiungili a .gitignore, git commit --amend) e, se un segreto era reale, va ruotato.]`
    : `\n[ATTENZIONE: in stage ci sono file che di solito hanno segreti: ${list}. Toglili prima del commit: git restore --staged FILE e aggiungili a .gitignore.]`;
}
