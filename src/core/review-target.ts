import { existsSync } from "node:fs";
import { posix, relative, resolve, sep } from "node:path";
import type { CodeReviewRequest } from "./code-review.js";
import { runCommand, type CommandRunner } from "./pr-target.js";

const isRange = (word: string): boolean => word.includes("..") && !/^\.{1,2}(?:[/\\]|$)/.test(word) && !/[/\\]\.\.(?:[/\\]|$)/.test(word) || /\^[!-]\d*$/.test(word);

export async function resolveReviewTarget(request: CodeReviewRequest, cwd: string, command: CommandRunner = runCommand): Promise<CodeReviewRequest> {
  if (request.target === undefined) return request;
  const { target, ...rest } = request, words = target.split(/\s+/);
  const revision = async (word: string): Promise<boolean> => isRange(word) || !word.startsWith("-") && await command("git", ["rev-parse", "--verify", "--quiet", "--end-of-options", `${word}^{commit}`], cwd).then(() => true, () => false);
  const compared = await revision(words[0]!), left = compared ? words.slice(1) : words;
  const firstText = left.findIndex(word => !existsSync(resolve(cwd, word))), paths = firstText < 0 ? left : left.slice(0, firstText), note = firstText < 0 ? "" : left.slice(firstText).join(" ");
  if (!compared && !paths.length && words.length === 1) throw new Error(`${target} non e' un ramo, un commit, un file o una cartella`);
  return { ...rest, ...(compared ? { target: words[0]! } : {}), ...(paths.length ? { paths } : {}), ...(note ? { note } : {}) };
}

export async function filesInside(files: readonly string[], paths: readonly string[] | undefined, cwd: string, command: CommandRunner = runCommand): Promise<readonly string[]> {
  if (!paths?.length) return files;
  const prefix = (await command("git", ["rev-parse", "--show-prefix"], cwd)).trim();
  const wanted = paths.flatMap(path => { const local = relative(cwd, resolve(cwd, path)).split(sep).join("/"); return [...new Set([posix.join(prefix, local), posix.normalize(local || ".")])].map(item => item.replace(/\/$/, "")); });
  return files.filter(file => wanted.some(path => path === "." || file === path || file.startsWith(path + "/")));
}
