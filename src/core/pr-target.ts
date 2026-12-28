import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { unattendedEnvironment } from "../tools/unattended-env.js";
import { forgeOf } from "./forge.js";
import { resolveMergeRequests } from "./mr-target.js";
import { internalEnvironment } from "./internal-env.js";

const run = promisify(execFile);
const PR_FIELDS = "number,title,url,baseRefName,headRefName,headRefOid";
export const MAX_STACK = 8;

export type CommandRunner = (file: "git" | "gh" | "glab", args: readonly string[], cwd: string) => Promise<string>;

export interface PullRequestRef { readonly number?: number; readonly repository?: string; readonly service?: "gitlab" }

export interface PullRequestScope {
  readonly number: number;
  readonly title: string;
  readonly repository: string;
  readonly baseBranch: string;
  readonly headBranch: string;
  readonly headCommit: string;
  readonly range: string;
  readonly gitlab?: { readonly project: number; readonly base: string; readonly start: string };
}

interface PullRequestData {
  readonly number: number;
  readonly title: string;
  readonly url: string;
  readonly baseRefName: string;
  readonly headRefName: string;
  readonly headRefOid: string;
}

export const runCommand: CommandRunner = async (file, args, cwd) => {
  try {
    return (await run(file, [...args], { cwd, maxBuffer: 8 * 1024 * 1024, timeout: 120_000, windowsHide: true, env: unattendedEnvironment(internalEnvironment(process.env, {}, { remote: true })) })).stdout;
  } catch (error) {
    const failure = error as NodeJS.ErrnoException & { readonly stderr?: string };
    if (file === "glab" && failure.code === "ENOENT") throw new Error("per le merge request serve GitLab CLI (glab) installato e con l'accesso fatto");
    if (file === "gh" && failure.code === "ENOENT") throw new Error("per le pull request serve GitHub CLI (gh) installato e con l'accesso fatto");
    throw new Error((failure.stderr ?? "").trim().split("\n")[0] || failure.message);
  }
};

export function parsePullRequest(text: string): PullRequestRef | undefined {
  const short = /^#?([1-9]\d{0,9})$/.exec(text);
  if (short) return { number: Number(short[1]) };
  const link = /^https:\/\/([^/\s]+\/[^/\s]+\/[^/\s]+)\/pull\/([1-9]\d{0,9})(?:[/?#]\S*)?$/.exec(text);
  if (link) return { number: Number(link[2]), repository: link[1]!.toLowerCase() };
  const merge = /^https:\/\/([^/\s]+(?:\/[^/\s]+){2,}?)\/-\/merge_requests\/([1-9]\d{0,9})(?:[/?#]\S*)?$/.exec(text);
  return merge ? { number: Number(merge[2]), repository: merge[1]!.toLowerCase(), service: "gitlab" } : undefined;
}

export function repositoryOf(url: string): string | undefined {
  const match = /^(?:[a-z+]+:\/\/(?:[^@/\s]+@)?|[^@/\s]+@)([^/:\s]+)(?::\d+(?=\/))?[/:]([^/\s]+(?:\/[^/\s]+?)+?)(?:\.git)?\/?$/i.exec(url.trim());
  return match ? `${match[1]}/${match[2]}`.toLowerCase() : undefined;
}

export async function remoteFor(repository: string, cwd: string, command: CommandRunner): Promise<string> {
  const rows = (await command("git", ["config", "--get-regexp", "^remote\\..*\\.url$"], cwd).catch(() => "")).split("\n");
  for (const row of rows) {
    const match = /^remote\.(.+)\.url (.+)$/.exec(row.trim());
    if (match && repositoryOf(match[2]!) === repository) return match[1]!;
  }
  throw new Error(`la pull request e' di ${repository}, che non e' tra i remoti di questa cartella`);
}

function parseData(text: string): PullRequestData {
  const data = JSON.parse(text) as Partial<PullRequestData>;
  const strings = [data.title, data.url, data.baseRefName, data.headRefName, data.headRefOid];
  if (!Number.isInteger(data.number) || strings.some(value => typeof value !== "string")) throw new Error("risposta di gh non valida");
  return data as PullRequestData;
}

async function scopeOf(data: PullRequestData, cwd: string, command: CommandRunner): Promise<PullRequestScope> {
  const repository = parsePullRequest(data.url)?.repository;
  if (!repository) throw new Error("indirizzo della pull request non riconosciuto");
  const remote = await remoteFor(repository, cwd, command), refs = `refs/talos/pr/${data.number}`;
  await command("git", ["fetch", "--no-tags", "--quiet", "--end-of-options", remote,
    `+refs/heads/${data.baseRefName}:${refs}/base`, `+refs/pull/${data.number}/head:${refs}/head`], cwd);
  return { number: data.number, title: data.title.replace(/\s+/g, " ").trim().slice(0, 200), repository, baseBranch: data.baseRefName,
    headBranch: data.headRefName, headCommit: data.headRefOid, range: `${refs}/base...${refs}/head` };
}

export async function resolvePullRequests(ref: PullRequestRef, stack: boolean, cwd: string, command: CommandRunner = runCommand): Promise<readonly PullRequestScope[]> {
  if (ref.service === "gitlab" || !ref.repository && await forgeOf(cwd) === "gitlab") return resolveMergeRequests(ref, stack, cwd, command);
  const selector = ref.number === undefined ? [] : [ref.repository ? `https://${ref.repository}/pull/${ref.number}` : String(ref.number)];
  const scopes: PullRequestScope[] = [];
  let data: PullRequestData | undefined = parseData(await command("gh", ["pr", "view", ...selector, "--json", PR_FIELDS], cwd));
  while (data) {
    const scope = await scopeOf(data, cwd, command);
    scopes.unshift(scope);
    if (!stack) break;
    const parents = JSON.parse(await command("gh", ["pr", "list", `--repo=${scope.repository}`, `--head=${scope.baseBranch}`, "--state=open", "--limit=2", "--json", PR_FIELDS], cwd)) as unknown[];
    if (parents.length > 1) throw new Error(`piu' pull request aperte partono da ${scope.baseBranch}: indica il ramo da esaminare`);
    const parent: PullRequestData | undefined = parents.length ? parseData(JSON.stringify(parents[0])) : undefined;
    if (parent && scopes.some(item => item.number === parent.number)) break;
    if (parent && scopes.length >= MAX_STACK) throw new Error(`la pila supera ${MAX_STACK} pull request`);
    data = parent;
  }
  return scopes;
}
