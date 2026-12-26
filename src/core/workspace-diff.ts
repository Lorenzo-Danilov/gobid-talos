import { execFile } from "node:child_process";
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from "node:fs";
import { basename, join } from "node:path";
import { liveSecretValues, maskEnvText, redactText, secretFileKind } from "./secrets.js";
import type { ToolContext } from "./types.js";

export type WorkspaceDiffSource = Pick<ToolContext, "cwd" | "env" | "fsRoots" | "filePolicy">;
export type FileDiffState = "modified" | "added" | "deleted" | "untracked";
export type HiddenReason = "secret" | "policy" | "binary" | "large" | "link";

export interface FileDiff {
  readonly path: string;
  readonly state: FileDiffState;
  readonly added: number;
  readonly removed: number;
  readonly lines: readonly string[];
  readonly hidden?: HiddenReason;
  readonly truncated?: true;
}

export interface RepositoryDiff {
  readonly root: string;
  readonly name: string;
  readonly branch: string;
  readonly files: readonly FileDiff[];
  readonly truncated: boolean;
  readonly error?: string;
  readonly base?: string;
  readonly missingBase?: true;
}

export const MAIN_BRANCH = Symbol("main-branch");
export type DiffBase = string | typeof MAIN_BRANCH;

const MAX_OUTPUT = 16 * 1024 * 1024;
const MAX_FILE_LINES = 3000;
const MAX_UNTRACKED = 300;
const MAX_UNTRACKED_BYTES = 256 * 1024;
const GIT_TIMEOUT_MS = 30_000;
const MAIN_NAMES = ["main", "master", "trunk", "develop"];
const UNSAFE = /[\x00-\x09\x0b-\x1f\x7f-\x9f\u{200e}\u{200f}\u{202a}-\u{202e}\u{2066}-\u{2069}]/gu;

const visible = (text: string): string => text.replace(/\t/g, "    ")
  .replace(UNSAFE, char => `<U+${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}>`);

interface GitResult { readonly ok: boolean; readonly stdout: string; readonly stderr: string; readonly truncated: boolean }

const SAFE_CONFIG: readonly (readonly [string, string])[] = [
  ["core.fsmonitor", "false"], ["core.untrackedCache", "false"], ["core.hooksPath", "/dev/null"], ["core.quotePath", "false"],
  ["protocol.allow", "never"],
];

function gitEnv(env: NodeJS.ProcessEnv, extra: readonly (readonly [string, string])[]): NodeJS.ProcessEnv {
  const clean = Object.fromEntries(Object.entries(env).filter(([name]) => !name.toUpperCase().startsWith("GIT_")));
  const config = [...SAFE_CONFIG, ...extra];
  return {
    ...clean, GIT_OPTIONAL_LOCKS: "0", GIT_NO_LAZY_FETCH: "1", GIT_TERMINAL_PROMPT: "0", LC_ALL: "C", GIT_CONFIG_COUNT: String(config.length),
    ...Object.fromEntries(config.flatMap(([key, value], index) => [[`GIT_CONFIG_KEY_${index}`, key], [`GIT_CONFIG_VALUE_${index}`, value]])),
  };
}

function git(cwd: string, args: readonly string[], env: NodeJS.ProcessEnv, signal?: AbortSignal): Promise<GitResult> {
  return new Promise(resolve => {
    const child = execFile("git", ["--no-optional-locks", "--no-pager", ...args],
      { cwd, env, signal, maxBuffer: MAX_OUTPUT, timeout: GIT_TIMEOUT_MS, windowsHide: true, encoding: "utf8" },
      (error, stdout, stderr) => {
        const truncated = (error as NodeJS.ErrnoException | null)?.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER";
        resolve({ ok: !error || truncated, stdout, stderr: stderr.trim() || (error?.message ?? ""), truncated });
      });
    child.stdin?.on("error", () => {});
    child.stdin?.end();
  });
}

async function neutralFilters(root: string, env: NodeJS.ProcessEnv, signal?: AbortSignal): Promise<readonly (readonly [string, string])[]> {
  const listed = await git(root, ["config", "--null", "--name-only", "--get-regexp", "^filter\\..*\\.(clean|smudge|process|required)$"], gitEnv(env, []), signal);
  return [...new Set(listed.stdout.split("\0").filter(Boolean))].map(key => [key, key.endsWith(".required") ? "false" : ""] as const);
}

const ESCAPES: Readonly<Record<string, number>> = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13, '"': 34, "\\": 92 };

function unquote(path: string): string {
  if (!path.startsWith('"')) return path;
  const parts = path.slice(1, -1).match(/\\[0-3][0-7]{2}|\\[\s\S]|[^\\]+/g) ?? [];
  return Buffer.concat(parts.map(part => !part.startsWith("\\") ? Buffer.from(part, "utf8")
    : Buffer.from([part.length === 4 ? parseInt(part.slice(1), 8) : ESCAPES[part[1]!] ?? 63]))).toString("utf8");
}

function headerPath(header: string): string {
  const both = header.slice("diff --git ".length);
  return unquote(both.slice(0, (both.length - 1) / 2)).slice(2);
}

function readable(source: WorkspaceDiffSource, full: string): boolean {
  try { source.filePolicy?.access?.(full, "read"); } catch { return false; }
  return source.filePolicy?.visible?.(full) !== false;
}

function maskedLines(path: string, lines: readonly string[], secret: boolean, values: readonly string[]): Pick<FileDiff, "lines" | "hidden"> {
  const kind = secret ? "key" : secretFileKind(path);
  if (kind === "key") return { lines: [], hidden: "secret" };
  if (kind === "env") return { lines: lines.map(line => line.startsWith("@@") ? /^@@[^@]*@@/.exec(line)?.[0] ?? "@@"
    : line.startsWith("\\") ? line : (line[0] ?? "") + maskEnvText(line.slice(1))) };
  return { lines: lines.length ? redactText(lines.join("\n"), values).split("\n") : [] };
}

function fileDiff(source: WorkspaceDiffSource, root: string, path: string, state: FileDiffState, body: readonly string[], values: readonly string[]): FileDiff {
  const full = join(root, path), kept = body.slice(0, MAX_FILE_LINES), shown = visible(path);
  if (!readable(source, full)) return { path: shown, state, added: 0, removed: 0, lines: [], hidden: "policy" };
  const counts = { added: body.filter(line => line.startsWith("+")).length, removed: body.filter(line => line.startsWith("-")).length };
  const { lines, hidden } = maskedLines(path, kept, source.filePolicy?.secret?.(full) === true, values);
  return { path: shown, state, ...counts, lines: lines.map(visible), ...(hidden ? { hidden } : {}), ...(body.length > kept.length ? { truncated: true as const } : {}) };
}

export function parsePatch(patch: string, source: WorkspaceDiffSource, root: string, values: readonly string[]): readonly FileDiff[] {
  return patch.split(/^(?=diff --git )/m).filter(chunk => chunk.startsWith("diff --git ")).map(chunk => {
    const lines = chunk.replace(/\n$/, "").split("\n"), first = lines.findIndex(line => line.startsWith("@@ "));
    const head = first < 0 ? lines : lines.slice(0, first), body = first < 0 ? [] : lines.slice(first);
    const state = head.some(line => line.startsWith("new file mode")) ? "added" : head.some(line => line.startsWith("deleted file mode")) ? "deleted" : "modified";
    const file = fileDiff(source, root, headerPath(lines[0]!), state, body, values);
    return !file.hidden && head.some(line => line.startsWith("Binary files ")) ? { ...file, hidden: "binary" as const } : file;
  });
}

function untrackedFile(source: WorkspaceDiffSource, root: string, path: string, values: readonly string[]): FileDiff {
  const full = join(root, path), empty = { path: visible(path), state: "untracked" as const, added: 0, removed: 0, lines: [] };
  if (!readable(source, full)) return { ...empty, hidden: "policy" };
  let fd: number | undefined;
  try {
    if (!lstatSync(full).isFile()) return { ...empty, hidden: "link" };
    fd = openSync(full, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    const stat = fstatSync(fd);
    if (!stat.isFile()) return { ...empty, hidden: "link" };
    if (stat.size > MAX_UNTRACKED_BYTES) return { ...empty, hidden: "large" };
    const buffer = Buffer.alloc(stat.size), data = buffer.subarray(0, readSync(fd, buffer, 0, stat.size, 0));
    if (data.includes(0)) return { ...empty, hidden: "binary" };
    const text = data.toString("utf8").replace(/\n$/, "");
    return fileDiff(source, root, path, "untracked", text ? text.split("\n").map(line => "+" + line) : [], values);
  } catch { return { ...empty, hidden: "link" }; }
  finally { if (fd !== undefined) closeSync(fd); }
}

async function branchPoint(root: string, base: DiffBase, env: NodeJS.ProcessEnv, signal?: AbortSignal): Promise<{ readonly name: string; readonly commit: string } | undefined> {
  const published = typeof base === "string" ? "" : (await git(root, ["symbolic-ref", "--short", "-q", "refs/remotes/origin/HEAD"], env, signal)).stdout.trim();
  const names = typeof base === "string" ? [base, `origin/${base}`] : [published, ...MAIN_NAMES.flatMap(name => [`origin/${name}`, name])];
  for (const name of names.filter(item => item && !item.startsWith("-"))) {
    const found = await git(root, ["merge-base", "HEAD", name], env, signal);
    if (found.ok && found.stdout.trim()) return { name, commit: found.stdout.trim().split("\n")[0]! };
  }
  return undefined;
}

async function repositoryDiff(source: WorkspaceDiffSource, root: string, values: readonly string[], signal?: AbortSignal, base?: DiffBase): Promise<RepositoryDiff> {
  const outer = source.env ?? process.env, env = gitEnv(outer, await neutralFilters(root, outer, signal));
  const [branch, head] = await Promise.all([git(root, ["symbolic-ref", "--short", "-q", "HEAD"], env, signal), git(root, ["rev-parse", "--verify", "-q", "HEAD"], env, signal)]);
  const point = base !== undefined && head.ok ? await branchPoint(root, base, env, signal) : undefined;
  const against = point ? point.commit : head.ok ? head.stdout.trim() : (await git(root, ["hash-object", "-t", "tree", "--stdin"], env, signal)).stdout.trim();
  const [patch, others] = await Promise.all([
    git(root, ["diff", "--no-ext-diff", "--no-textconv", "--no-color", "--no-renames", "--ignore-submodules=dirty", "--submodule=short",
      "--src-prefix=a/", "--dst-prefix=b/", "--end-of-options", against, "--"], env, signal),
    git(root, ["ls-files", "--others", "--exclude-standard", "-z"], env, signal),
  ]);
  const extra = others.stdout.split("\0").filter(path => path && !path.endsWith("/"));
  return {
    root, name: visible(basename(root) || root), branch: visible(branch.stdout.trim() || head.stdout.trim().slice(0, 8)),
    files: [...parsePatch(patch.stdout, source, root, values), ...extra.slice(0, MAX_UNTRACKED).map(path => untrackedFile(source, root, path, values))],
    truncated: patch.truncated || others.truncated || extra.length > MAX_UNTRACKED,
    ...(patch.ok ? {} : { error: visible(patch.stderr.split("\n")[0] ?? "") }),
    ...(point ? { base: visible(point.name) } : base !== undefined ? { missingBase: true as const } : {}),
  };
}

export async function workspaceDiffs(source: WorkspaceDiffSource, signal?: AbortSignal, base?: DiffBase): Promise<readonly RepositoryDiff[]> {
  const env = gitEnv(source.env ?? process.env, []), folders = [...new Set([source.cwd, ...source.fsRoots ?? []])];
  const roots = await Promise.all(folders.map(async folder => (await git(folder, ["rev-parse", "--show-toplevel"], env, signal)).stdout.replace(/\r?\n$/, "")));
  const live = liveSecretValues(source), values = [...live.vault, ...live.other];
  return Promise.all([...new Set(roots.filter(Boolean))].map(root => repositoryDiff(source, root, values, signal, base)));
}
