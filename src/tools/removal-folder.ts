import { dirname } from "node:path";
import type { ConfirmOrigin } from "../core/types.js";
import { resolveWord, walkShell, type ShellWord } from "./shell-walk.js";

export const UNKNOWN_FOLDER = "?";
const MAX_FOLDERS = 4;

const literalTargets = (args: readonly ShellWord[]): readonly ShellWord[] => {
  const end = args.findIndex(word => word.text === "--");
  return end < 0 ? args.filter(word => !word.text.startsWith("-")) : [...args.slice(0, end).filter(word => !word.text.startsWith("-")), ...args.slice(end + 1)];
};
const hasShortFlag = (args: readonly ShellWord[], letters: RegExp): boolean => args.some(word => /^-[A-Za-z]+$/.test(word.text) && letters.test(word.text));
const isRecursive = (args: readonly ShellWord[]): boolean => hasShortFlag(args, /[rR]/) || args.some(word => word.text === "--recursive");

function gitFolder(args: readonly ShellWord[], cwd: string | undefined, env?: NodeJS.ProcessEnv): string | undefined {
  const at = args.findIndex(word => word.text === "-C");
  return at < 0 ? cwd : args[at + 1] ? resolveWord(args[at + 1]!, cwd, env) : undefined;
}

export function removalFolders(command: string, cwd: string, shell: "posix" | "other" = "posix", env?: NodeJS.ProcessEnv): readonly string[] {
  if (shell === "other") return /\b(?:Remove-Item|ri|rm|del|erase|rd|rmdir)\b[^\n;|]*(?:\s-r(?:ec(?:urse)?)?\b|\s-rf\b|\s\/s\b)/i.test(command) ? [cwd] : [];
  const found = new Set<string>();
  walkShell(command, cwd, call => {
    const add = (folder: string | undefined): void => { found.add(folder ?? UNKNOWN_FOLDER); };
    if (call.program === "rm" && isRecursive(call.args)) {
      const targets = literalTargets(call.args);
      if (!targets.length || call.viaXargs) add(undefined);
      for (const target of targets) { const path = resolveWord(target, call.cwd, env); add(path === undefined ? undefined : dirname(path)); }
    } else if (call.program === "find" && call.args.some((word, index) => word.text === "-delete" || /^-(?:exec|execdir|ok|okdir)$/.test(word.text) && call.args[index + 1]?.text.split("/").at(-1) === "rm")) {
      const end = call.args.findIndex(word => word.text.startsWith("-") || word.text === "(" || word.text === "!"), roots = call.args.slice(0, end < 0 ? undefined : end);
      if (!roots.length) add(call.cwd);
      for (const root of roots) add(resolveWord(root, call.cwd, env));
    } else if (call.program === "git" && call.args.some(word => word.text === "clean") && !hasShortFlag(call.args, /n/) && hasShortFlag(call.args, /d/)) add(gitFolder(call.args, call.cwd, env));
  }, env);
  return [...found];
}

export function removalOrigin(command: string, cwd: string, shell: "posix" | "other", agent = "Talos", env?: NodeJS.ProcessEnv): ConfirmOrigin | undefined {
  const folders = removalFolders(command, cwd, shell, env);
  if (!folders.length) return undefined;
  return { agent, action: "bash", folders: folders.length > MAX_FOLDERS ? [...folders.slice(0, MAX_FOLDERS), "+" + (folders.length - MAX_FOLDERS)] : folders };
}
