import { execFile } from "node:child_process";
import { internalEnvironment } from "./internal-env.js";
import { recordOrEmpty } from "./values.js";

export type CheckState = "passed" | "failed" | "running" | "skipped";
export interface PullRequestCheck { readonly name: string; readonly state: CheckState; readonly url?: string }
export interface PullRequest {
  readonly number: number; readonly title: string; readonly url: string; readonly state: string; readonly draft: boolean;
  readonly branch: string; readonly base: string; readonly review: string; readonly conflicts: boolean;
  readonly additions?: number; readonly deletions?: number; readonly changedFiles: number; readonly checks: readonly PullRequestCheck[];
}
export type PullRequestProblem = "no-tool" | "signed-out" | "no-repository" | "none" | "failed";
export type RunForge = (args: readonly string[], cwd: string, signal: AbortSignal) => Promise<string>;
export interface Forge {
  readonly id: "github" | "gitlab"; readonly tool: string; readonly service: string; readonly sign: string; readonly site: string;
  branch(cwd: string, signal: AbortSignal, target?: number): Promise<PullRequest | undefined>;
  open(cwd: string, signal: AbortSignal): Promise<readonly PullRequest[]>;
  comments?(cwd: string, signal: AbortSignal, target: number): Promise<readonly string[]>;
}

const FIELDS = "number,title,url,state,isDraft,reviewDecision,mergeable,headRefName,baseRefName,statusCheckRollup,additions,deletions,changedFiles";
export const FORGE_TIMEOUT_MS = 30_000;
const LIST_LIMIT = 30;
const FAILED = new Set(["FAILURE", "ERROR", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE"]);
const SKIPPED = new Set(["SKIPPED", "NEUTRAL", "STALE"]);

export class PullRequestError extends Error {
  constructor(readonly problem: PullRequestProblem, message: string) { super(message); }
}

export const runGh: RunForge = (args, cwd, signal) => new Promise((resolve, reject) => {
  execFile("gh", [...args], { cwd, signal, timeout: FORGE_TIMEOUT_MS, windowsHide: true, maxBuffer: 16 * 1024 * 1024, env: internalEnvironment(process.env, { GH_PROMPT_DISABLED: "1", NO_COLOR: "1" }, { remote: true }) }, (error, stdout, stderr) => {
    if (!error) return resolve(stdout);
    const text = `${stderr}`.trim();
    const problem: PullRequestProblem = (error as NodeJS.ErrnoException).code === "ENOENT" ? "no-tool" : /auth login|not logged|authentication|HTTP 401/i.test(text) ? "signed-out"
      : /no pull requests found/i.test(text) ? "none" : /not a git repository|no git remotes|none of the git remotes/i.test(text) ? "no-repository" : "failed";
    reject(new PullRequestError(problem, text.split("\n")[0] || error.message));
  });
});

function checkOf(raw: unknown): PullRequestCheck & { readonly key: string } {
  const item = recordOrEmpty(raw), name = String(item["name"] ?? item["context"] ?? "check"), url = item["detailsUrl"] ?? item["targetUrl"];
  const outcome = String(item["conclusion"] || item["state"] || ""), running = item["status"] !== undefined && item["status"] !== "COMPLETED" || ["PENDING", "EXPECTED"].includes(outcome);
  return { key: `${String(item["workflowName"] ?? "")}/${name}`, name, state: running ? "running" : FAILED.has(outcome) ? "failed" : SKIPPED.has(outcome) ? "skipped" : "passed", ...(typeof url === "string" && url ? { url } : {}) };
}

export function parsePullRequest(raw: unknown): PullRequest {
  const item = recordOrEmpty(raw), rollup = Array.isArray(item["statusCheckRollup"]) ? item["statusCheckRollup"] : [];
  const checks = [...new Map(rollup.map(checkOf).map(check => [check.key, check])).values()].map(({ key: _key, ...check }) => check);
  return { number: Number(item["number"]), title: String(item["title"] ?? ""), url: String(item["url"] ?? ""), state: String(item["state"] ?? "OPEN"), draft: item["isDraft"] === true,
    branch: String(item["headRefName"] ?? ""), base: String(item["baseRefName"] ?? ""), review: String(item["reviewDecision"] ?? ""), conflicts: item["mergeable"] === "CONFLICTING",
    additions: Number(item["additions"] ?? 0), deletions: Number(item["deletions"] ?? 0), changedFiles: Number(item["changedFiles"] ?? 0), checks };
}

export async function branchPullRequest(cwd: string, signal: AbortSignal, run: RunForge = runGh, target?: number): Promise<PullRequest | undefined> {
  try { return parsePullRequest(JSON.parse(await run(["pr", "view", ...(target ? [String(target)] : []), "--json", FIELDS], cwd, signal))); }
  catch (error) { if (error instanceof PullRequestError && error.problem === "none") return undefined; throw error; }
}

export async function openPullRequests(cwd: string, signal: AbortSignal, run: RunForge = runGh): Promise<readonly PullRequest[]> {
  const rows: unknown = JSON.parse(await run(["pr", "list", "--limit", String(LIST_LIMIT), "--json", FIELDS], cwd, signal));
  return Array.isArray(rows) ? rows.map(parsePullRequest) : [];
}

export async function pullRequestComments(cwd: string, signal: AbortSignal, target: number, run: RunForge = runGh): Promise<readonly string[]> {
  const item = recordOrEmpty(JSON.parse(await run(["pr", "view", String(target), "--json", "comments,reviews"], cwd, signal)));
  return [item["comments"], item["reviews"]].flatMap(rows => Array.isArray(rows) ? rows : []).map(recordOrEmpty)
    .filter(row => row["viewerDidAuthor"] !== true && typeof row["id"] === "string").map(row => String(row["id"]));
}

export function githubForge(run: RunForge = runGh): Forge {
  return { id: "github", tool: "gh", service: "GitHub", sign: "#", site: "cli.github.com",
    branch: (cwd, signal, target) => branchPullRequest(cwd, signal, run, target), open: (cwd, signal) => openPullRequests(cwd, signal, run),
    comments: (cwd, signal, target) => pullRequestComments(cwd, signal, target, run) };
}
