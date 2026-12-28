import { execFile } from "node:child_process";
import { internalEnvironment } from "./internal-env.js";
import { FORGE_TIMEOUT_MS, PullRequestError, type CheckState, type Forge, type PullRequest, type PullRequestCheck, type PullRequestProblem, type RunForge } from "./pull-requests.js";
import { recordOrEmpty } from "./values.js";

const LIST_LIMIT = 30, JOB_LIMIT = 100, NOTE_LIMIT = 100;
const STATES: Readonly<Record<string, string>> = { opened: "OPEN", merged: "MERGED", closed: "CLOSED", locked: "CLOSED" };
const JOB_STATES: Readonly<Record<string, CheckState>> = { success: "passed", failed: "failed", canceled: "failed", skipped: "skipped", manual: "skipped" };
const text = (value: unknown): string => typeof value === "string" ? value : "";
const count = (value: unknown): number => Number.parseInt(String(value ?? 0), 10) || 0;

function problemOf(error: Error, detail: string): PullRequestProblem {
  if ((error as NodeJS.ErrnoException).code === "ENOENT") return "no-tool";
  if (/no (?:open )?merge requests? (?:available|found)/i.test(detail)) return "none";
  if (/not a git repository|no git remotes|none of the git remotes/i.test(detail)) return "no-repository";
  return /auth login|not logged|authenticat|\b401\b/i.test(detail) ? "signed-out" : "failed";
}

export const runGlab: RunForge = (args, cwd, signal) => new Promise((resolve, reject) => {
  execFile("glab", [...args], { cwd, signal, timeout: FORGE_TIMEOUT_MS, windowsHide: true, maxBuffer: 16 * 1024 * 1024, env: internalEnvironment(process.env, { NO_PROMPT: "1", GLAB_NO_PROMPT: "1", GLAB_CHECK_UPDATE: "false", NO_COLOR: "1" }, { remote: true }) }, (error, stdout, stderr) => {
    if (!error) return resolve(stdout);
    const detail = `${stderr}`.trim(), lines = detail.split("\n").map(line => line.trim()).filter(line => line && line !== "ERROR");
    reject(new PullRequestError(problemOf(error, detail), lines[0] || error.message));
  });
});

function jobCheck(raw: unknown): PullRequestCheck {
  const job = recordOrEmpty(raw), status = text(job["status"]), url = text(job["web_url"]);
  const state = status === "failed" && job["allow_failure"] === true ? "skipped" : JOB_STATES[status] ?? "running";
  return { name: text(job["name"]) || "job", state, ...(url ? { url } : {}) };
}

function pipelineChecks(pipeline: Readonly<Record<string, unknown>>, jobs: unknown): readonly PullRequestCheck[] {
  if (Array.isArray(jobs) && jobs.length) return jobs.map(jobCheck);
  return pipeline["status"] ? [jobCheck({ name: "pipeline", status: pipeline["status"], web_url: pipeline["web_url"] })] : [];
}

function reviewOf(status: string, approvals: Readonly<Record<string, unknown>>): string {
  if (status === "requested_changes") return "CHANGES_REQUESTED";
  if (count(approvals["approvals_left"]) > 0) return "REVIEW_REQUIRED";
  return Array.isArray(approvals["approved_by"]) && approvals["approved_by"].length ? "APPROVED" : "";
}

export function parseMergeRequest(raw: unknown, jobs: unknown = [], approvals: unknown = {}): PullRequest {
  const item = recordOrEmpty(raw), status = text(item["detailed_merge_status"]);
  return {
    number: count(item["iid"]), title: text(item["title"]), url: text(item["web_url"]), state: STATES[text(item["state"])] ?? "OPEN", draft: item["draft"] === true || item["work_in_progress"] === true,
    branch: text(item["source_branch"]), base: text(item["target_branch"]), review: reviewOf(status, recordOrEmpty(approvals)), conflicts: item["has_conflicts"] === true || status === "conflict",
    changedFiles: count(item["changes_count"]), checks: pipelineChecks(recordOrEmpty(item["head_pipeline"]), jobs),
  };
}

export function gitlabForge(run: RunForge = runGlab): Forge {
  const optional = async (path: string, cwd: string, signal: AbortSignal): Promise<unknown> => {
    try { return JSON.parse(await run(["api", path], cwd, signal)); } catch (error) { if (signal.aborted) throw error; return undefined; }
  };
  return {
    id: "gitlab", tool: "glab", service: "GitLab", sign: "!", site: "gitlab.com/gitlab-org/cli",
    async branch(cwd, signal, target) {
      let item: Readonly<Record<string, unknown>>;
      try { item = recordOrEmpty(JSON.parse(await run(["mr", "view", ...(target ? [String(target)] : []), "--output", "json"], cwd, signal))); }
      catch (error) { if (error instanceof PullRequestError && error.problem === "none") return undefined; throw error; }
      const project = count(item["project_id"]) || ":id", head = recordOrEmpty(item["head_pipeline"]), pipeline = count(head["id"]);
      const [jobs, approvals] = await Promise.all([
        pipeline ? optional(`projects/${count(head["project_id"]) || project}/pipelines/${pipeline}/jobs?per_page=${JOB_LIMIT}`, cwd, signal) : [],
        optional(`projects/${project}/merge_requests/${count(item["iid"])}/approvals`, cwd, signal),
      ]);
      return parseMergeRequest(item, jobs, approvals);
    },
    async open(cwd, signal) {
      const rows: unknown = JSON.parse(await run(["mr", "list", "--per-page", String(LIST_LIMIT), "--output", "json"], cwd, signal));
      return Array.isArray(rows) ? rows.map(row => parseMergeRequest(row)) : [];
    },
    async comments(cwd, signal, target) {
      const read = async (path: string): Promise<unknown> => JSON.parse(await run(["api", path], cwd, signal));
      const [notes, me] = await Promise.all([read(`projects/:id/merge_requests/${target}/notes?per_page=${NOTE_LIMIT}&order_by=created_at&sort=desc`), optional("user", cwd, signal)]);
      const own = count(recordOrEmpty(me)["id"]);
      return (Array.isArray(notes) ? notes : []).map(recordOrEmpty)
        .filter(note => note["system"] !== true && count(note["id"]) > 0 && !(own && count(recordOrEmpty(note["author"])["id"]) === own)).map(note => String(note["id"]));
    },
  };
}
