import { isAbsolute, join, resolve } from "node:path";
import { runGit } from "../gobidgroup/worktree.js";

type Data = Record<string, unknown>;
export interface VcsHost {
  cwd(): string;
  allowRead(path: string): Promise<string>;
  runMutating(cwd: string, args: readonly string[]): Promise<{ exitCode: number; stdout: string; stderr: string }>;
  signal: AbortSignal;
}

const SAFE = ["-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null"];
const vcsGit = async (host: VcsHost, cwd: string, args: readonly string[]) => {
  const result = await runGit(cwd, [...SAFE, ...args], host.signal);
  host.signal.throwIfAborted();
  return result;
};
const vcsArg = (value: unknown, name: string): string => {
  if (typeof value !== "string" || !value || value.length > 4096 || value.includes("\0")) throw new Error(name + " non valido");
  return value;
};
const pathOf = (host: VcsHost, input: Data) => host.allowRead(resolve(host.cwd(), vcsArg(input.path ?? ".", "path")));
const STATES: Record<string, "modified" | "added" | "deleted" | "untracked" | "conflict"> = { M: "modified", T: "modified", A: "added", D: "deleted", R: "added", C: "added", U: "conflict", "?": "untracked" };

async function defaultBranch(host: VcsHost, root: string): Promise<string | null> {
  const head = await vcsGit(host, root, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"]);
  if (head.code === 0 && head.stdout) return head.stdout.replace(/^origin\//, "");
  for (const name of ["main", "master", "develop"]) if ((await vcsGit(host, root, ["rev-parse", "--verify", "--quiet", "refs/heads/" + name])).code === 0) return name;
  return null;
}

export function createVcsCore(host: VcsHost) {
  const detect = async (input: Data) => {
    const path = await pathOf(host, input);
    const top = await vcsGit(host, path, ["rev-parse", "--show-toplevel"]);
    if (top.code !== 0 || !top.stdout) return null;
    const root = top.stdout;
    const common = await vcsGit(host, root, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
    const mainRoot = common.code === 0 && common.stdout && !common.stdout.startsWith(join(root, ".git")) ? resolve(common.stdout, "..") : null;
    const revision = await vcsGit(host, root, ["rev-parse", "HEAD"]), branch = await vcsGit(host, root, ["symbolic-ref", "--short", "-q", "HEAD"]);
    const remote = await vcsGit(host, root, ["remote", "get-url", "origin"]);
    return { vcs: "git", root, mainRoot, revision: revision.code === 0 ? revision.stdout : null, branch: branch.code === 0 && branch.stdout ? branch.stdout : null,
      defaultBranch: await defaultBranch(host, root), remote: remote.code === 0 ? remote.stdout.replace(/^(https?:\/\/)[^/@]+@/i, "$1") : null };
  };
  const status = async (input: Data) => {
    const path = await pathOf(host, input);
    const result = await vcsGit(host, path, ["status", "--porcelain=v2", "-z", "--untracked-files=normal"]);
    if (result.code !== 0) return { unknown: result.stderr.slice(0, 500) || "git status non riuscito" };
    const entries = result.stdout.split("\0").filter(Boolean), changes: { path: string; state: string }[] = [];
    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index]!, kind = entry[0];
      if (kind === "?") { changes.push({ path: entry.slice(2), state: "untracked" }); continue; }
      if (kind !== "1" && kind !== "2" && kind !== "u") continue;
      const fields = entry.split(" "), code = fields[1] ?? "..", file = fields.slice(kind === "1" ? 8 : kind === "2" ? 9 : 10).join(" ");
      if (kind === "2") index++;
      const key = kind === "u" ? "U" : (code[0] !== "." ? code[0] : code[1])!;
      changes.push({ path: file, state: STATES[key] ?? "modified" });
    }
    const ahead = await vcsGit(host, path, ["rev-list", "--count", "@{upstream}..HEAD"]);
    const revision = await vcsGit(host, path, ["rev-parse", "HEAD"]);
    return { changes, unpublished: ahead.code === 0 ? Number(ahead.stdout) || 0 : 0, ...(revision.code === 0 ? { revision: revision.stdout } : {}) };
  };
  const diff = async (input: Data) => {
    const path = await pathOf(host, input);
    if (input.vcs !== undefined && input.vcs !== "git") return { unknown: null };
    const paths = Array.isArray(input.paths) ? input.paths.map(item => vcsArg(item, "paths")) : [];
    let base = "HEAD";
    if (input.base === "default") {
      const branch = await defaultBranch(host, path);
      const merge = branch ? await vcsGit(host, path, ["merge-base", "HEAD", branch]) : undefined;
      if (!merge || merge.code !== 0) return { unknown: "ramo predefinito non trovato" };
      base = merge.stdout;
    }
    const numstat = await vcsGit(host, path, ["diff", "--numstat", "-z", "-M", base, "--", ...paths]);
    if (numstat.code !== 0) return { unknown: numstat.stderr.slice(0, 500) || null };
    const files: Data[] = [], parts = numstat.stdout.split("\0");
    for (let index = 0; index < parts.length; index++) {
      const row = parts[index]!; if (!row) continue;
      const [added, removed, name] = row.split("\t");
      const renamed = name === "";
      const from = renamed ? parts[++index]! : null, to = renamed ? parts[++index]! : name!;
      const binary = added === "-";
      const patch = input.isStatOnly === true || binary ? undefined : (await vcsGit(host, path, ["diff", "-M", base, "--", ...(from ? [from] : []), to])).stdout.slice(0, 200000);
      files.push({ path: to, renamedFrom: from, added: binary ? 0 : Number(added), removed: binary ? 0 : Number(removed), isBinary: binary, isUntracked: false, ...(patch !== undefined ? { patch } : {}) });
    }
    const untracked = await vcsGit(host, path, ["ls-files", "--others", "--exclude-standard", "-z", "--", ...paths]);
    for (const file of untracked.stdout.split("\0").filter(Boolean)) files.push({ path: file, renamedFrom: null, added: 0, removed: 0, isBinary: false, isUntracked: true });
    return { base, files };
  };
  const list = async (input: Data) => {
    const path = await pathOf(host, input);
    const result = await vcsGit(host, path, ["worktree", "list", "--porcelain"]);
    if (result.code !== 0) return [];
    return result.stdout.split(/\n\n+/).flatMap(block => {
      const tree = /^worktree (.+)$/m.exec(block)?.[1], branch = /^branch refs\/heads\/(.+)$/m.exec(block)?.[1];
      return tree ? [{ path: tree, vcs: "git", ...(branch ? { branch } : {}) }] : [];
    });
  };
  const isolate = async (input: Data) => {
    const name = vcsArg(input.name, "name");
    if (!/^[\w.-]{1,64}$/.test(name)) return { deny: "nome non valido" };
    const from = await host.allowRead(resolve(host.cwd(), vcsArg(input.from, "from")));
    const top = await vcsGit(host, from, ["rev-parse", "--show-toplevel"]);
    if (top.code !== 0) return { deny: "non e' un repository git" };
    const dir = join(top.stdout, ".talos", "worktrees", name), branch = "talos/" + name;
    const start = input.base === "fresh" ? await defaultBranch(host, top.stdout) ?? "HEAD" : "HEAD";
    const created = await host.runMutating(top.stdout, ["git", "worktree", "add", "-b", branch, dir, start]);
    if (created.exitCode !== 0) return { deny: (created.stderr || "git worktree add non riuscito").slice(0, 500) };
    const revision = await vcsGit(host, dir, ["rev-parse", "HEAD"]);
    return { path: dir, vcs: "git", branch, ...(revision.code === 0 ? { revision: revision.stdout } : {}) };
  };
  const release = async (input: Data) => {
    const path = await host.allowRead(isAbsolute(vcsArg(input.path, "path")) ? String(input.path) : resolve(host.cwd(), String(input.path)));
    const common = await vcsGit(host, path, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
    if (common.code !== 0) return { kept: "non e' una copia git" };
    const main = resolve(common.stdout, "..");
    if (main === path) return { kept: "la copia principale non si rilascia" };
    if (input.isDiscard !== true) {
      const dirty = await vcsGit(host, path, ["status", "--porcelain"]);
      if (dirty.stdout) return { kept: "modifiche non salvate" };
    }
    const removed = await host.runMutating(main, ["git", "worktree", "remove", ...(input.isDiscard === true ? ["--force"] : []), path]);
    return removed.exitCode === 0 ? { isReleased: true } : { kept: (removed.stderr || "git worktree remove non riuscito").slice(0, 500) };
  };
  return { detect, status, diff, list, isolate, release };
}
