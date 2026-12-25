import { secretFileKind } from "../core/secrets.js";
import { gitOutput } from "./git-output.js";
import { gitCall } from "./isolated-git-guard.js";
import { walkShell } from "./shell-walk.js";

export function commitSecretCheckEnabled(env: NodeJS.ProcessEnv): boolean {
  return !/^(0|off|false|no)$/i.test((env["TALOS_COMMIT_SECRET_CHECK"] ?? "").trim());
}

export function gitStagingCommand(command: string): "add" | "commit" | undefined {
  let found: "add" | "commit" | undefined;
  walkShell(command, undefined, call => {
    if (!/^git(?:\.exe)?$/i.test(call.program)) return;
    const { sub } = gitCall(call);
    if (sub === "commit") found = "commit";
    else if (sub === "add" || sub === "stage") found ??= "add";
  });
  return found;
}

export function secretPaths(paths: readonly string[]): string[] {
  return paths.filter((path) => secretFileKind(path) !== null);
}

export async function stagedSecretFiles(cwd: string, verb: "add" | "commit"): Promise<string[]> {
  const args = verb === "commit"
    ? ["diff-tree", "--no-commit-id", "--no-renames", "--name-only", "-r", "--diff-filter=AM", "-z", "HEAD"]
    : ["diff", "--cached", "--no-renames", "--name-only", "--diff-filter=AM", "-z"];
  const raw = await gitOutput(cwd, args);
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
