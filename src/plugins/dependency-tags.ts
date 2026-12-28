import { execFile } from "node:child_process";
import { relative, sep } from "node:path";
import { promisify } from "node:util";
import { internalEnvironment } from "../core/internal-env.js";
import { isInside } from "../core/path-inside.js";
import { dependencyVersionMatches } from "./dependencies.js";
import { isZipSource } from "./zip-source.js";

export type ListTags = (repository: string, env: NodeJS.ProcessEnv, signal: AbortSignal) => Promise<readonly string[]>;
const LIST_MS = 30_000;

export const remoteTags: ListTags = async (repository, env, signal) => {
  const { stdout } = await promisify(execFile)("git", ["-c", "protocol.file.allow=never", "ls-remote", "--tags", "--refs", "--", repository],
    { signal, timeout: LIST_MS, windowsHide: true, maxBuffer: 8 * 1024 * 1024, env: internalEnvironment(env, { GIT_TERMINAL_PROMPT: "0" }, { remote: true }) });
  return stdout.split("\n").flatMap(line => /\trefs\/tags\/(\S+)$/.exec(line)?.[1] ?? []);
};

function newerFirst(left: string, right: string): number {
  const [a, b] = [left, right].map(version => version.split(".").map(Number)) as [number[], number[]];
  return b[0]! - a[0]! || b[1]! - a[1]! || b[2]! - a[2]!;
}

function repositoryOf(candidate: string, marketplace: { readonly source: string; readonly path: string }): { readonly address: string; readonly folder: string } | undefined {
  const remote = candidate.startsWith("https://"), source = remote ? candidate : /^[\w.-]+\/[\w.-]+$/.test(marketplace.source) ? `https://github.com/${marketplace.source}.git` : marketplace.source;
  if (!source.startsWith("https://") || !remote && !isInside(marketplace.path, candidate)) return undefined;
  const [address = "", place = ""] = source.split("#"), [reference = "", inner = ""] = place.split("&path=");
  if (reference.startsWith("commit=") || isZipSource(address)) return undefined;
  return { address, folder: remote ? inner : [inner, relative(marketplace.path, candidate).split(sep).join("/")].filter(Boolean).join("/") };
}

export async function taggedPluginSource(name: string, range: string | undefined, candidate: string, marketplace: { readonly source: string; readonly path: string }, env: NodeJS.ProcessEnv, signal: AbortSignal, tagsOf: ListTags = remoteTags): Promise<string | undefined> {
  const repository = repositoryOf(candidate, marketplace);
  if (!repository) return undefined;
  const own = `${name}--v`, tags = await tagsOf(repository.address, env, signal);
  const versions = new Map(tags.flatMap(tag => {
    const version = tag.startsWith(own) ? tag.slice(own.length) : repository.folder ? "" : tag.replace(/^v/, "");
    return /^\d+\.\d+\.\d+$/.test(version) && dependencyVersionMatches(version, range) ? [[version, tag] as const] : [];
  }));
  const best = [...versions.keys()].sort(newerFirst)[0];
  return best === undefined ? undefined : `${repository.address}#${versions.get(best)!}${repository.folder ? "&path=" + repository.folder : ""}`;
}
