import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { forgeOf, remoteHost, type RunGit } from "../src/core/forge.js";
import { gitlabForge, parseMergeRequest } from "../src/core/merge-requests.js";
import { PullRequestError, type RunForge } from "../src/core/pull-requests.js";
import { pullRequestPanel, pullRequestSummary } from "../src/tui/pull-request-panel.js";

const signal = new AbortController().signal;
const frame = { signal } as unknown as Parameters<typeof pullRequestPanel>[1];
const RAW = { iid: 7, project_id: 10, title: "Accesso", web_url: "https://gitlab.com/a/b/-/merge_requests/7", state: "opened", draft: false, source_branch: "accesso", target_branch: "main",
  detailed_merge_status: "conflict", has_conflicts: true, changes_count: "1000+", head_pipeline: { id: 55, project_id: 20, status: "failed", web_url: "https://gitlab.com/p/55" } };
const JOBS = [{ name: "lint", status: "success" }, { name: "test", status: "failed", web_url: "https://gitlab.com/j/2" }, { name: "facoltativo", status: "failed", allow_failure: true }, { name: "build", status: "pending" }, { name: "pubblica", status: "manual" }];

function fakeGlab(replies: Readonly<Record<string, unknown>>, calls: string[] = []): RunForge {
  return async args => {
    const call = args.join(" "); calls.push(call);
    const found = Object.entries(replies).find(([start]) => call.startsWith(start));
    if (!found) throw new PullRequestError("failed", "404 Not found");
    if (found[1] instanceof Error) throw found[1];
    return JSON.stringify(found[1]);
  };
}

test("jobs are read from the project that owns the pipeline and keep their meaning", async () => {
  const calls: string[] = [];
  const forge = gitlabForge(fakeGlab({ "mr view": RAW, "api projects/20/pipelines/55/jobs": JOBS, "api projects/10/merge_requests/7/approvals": { approvals_left: 0, approved_by: [{}] } }, calls));
  const merge = await forge.branch("/x", signal);
  assert.deepEqual(merge?.checks.map(check => [check.name, check.state]), [["lint", "passed"], ["test", "failed"], ["facoltativo", "skipped"], ["build", "running"], ["pubblica", "skipped"]]);
  assert.deepEqual([merge?.number, merge?.state, merge?.review, merge?.conflicts, merge?.changedFiles], [7, "OPEN", "APPROVED", true, 1000]);
  assert.equal(calls[0], "mr view --output json");
  await forge.branch("/x", signal, 7);
  assert.ok(calls.includes("mr view 7 --output json"));
});

test("when the jobs cannot be read the pipeline outcome is shown instead of nothing", async () => {
  const merge = await gitlabForge(fakeGlab({ "mr view": RAW })).branch("/x", signal);
  assert.deepEqual(merge?.checks, [{ name: "pipeline", state: "failed", url: "https://gitlab.com/p/55" }]);
  assert.deepEqual(parseMergeRequest({ ...RAW, head_pipeline: null }).checks, []);
  assert.equal(parseMergeRequest({ ...RAW, detailed_merge_status: "requested_changes" }).review, "CHANGES_REQUESTED");
  assert.equal(parseMergeRequest({ ...RAW, state: "merged" }).state, "MERGED");
});

test("a branch without a merge request is not an error, a missing sign-in is", async () => {
  assert.equal(await gitlabForge(fakeGlab({ "mr view": new PullRequestError("none", "") })).branch("/x", signal), undefined);
  await assert.rejects(gitlabForge(fakeGlab({ "mr view": new PullRequestError("signed-out", "") })).branch("/x", signal), PullRequestError);
});

test("the panel speaks of merge requests and names glab", async () => {
  const forge = gitlabForge(fakeGlab({ "mr view": RAW, "mr list": [RAW, { ...RAW, iid: 8, title: "Altra" }], "api projects/20": JOBS }));
  let labels: string[] = [];
  const pick = (match: RegExp) => (async (options: { title: string; options: { label: string; value: unknown }[] }) => { labels = [options.title, ...options.options.map(option => option.label)]; return options.options.find(option => match.test(option.label)); }) as never;
  const prompt = await pullRequestPanel("/x", frame, forge, pick(/non superati|failed checks/));
  assert.match(prompt ?? "", /merge request !7.*test.*glab/);
  assert.equal(labels[0], "!7 Accesso");
  assert.ok(labels.some(label => label.startsWith("!8")));
  assert.match(pullRequestSummary(parseMergeRequest(RAW, JOBS)), /1 /);
  let message = "";
  const read = (async (options: { options: { detail: string }[] }) => { message = options.options[0]!.detail; return undefined; }) as never;
  await pullRequestPanel("/x", frame, gitlabForge(fakeGlab({ "mr view": new PullRequestError("signed-out", ""), "mr list": [] })), read);
  assert.match(message, /! glab auth login/);
  await pullRequestPanel("/x", frame, gitlabForge(fakeGlab({ "mr view": new PullRequestError("no-tool", ""), "mr list": [] })), read);
  assert.match(message, /glab.*GitLab|GitLab.*glab/);
});

test("the service is recognized from the remote, the chosen host or the CI file", async t => {
  const root = mkdtempSync(join(tmpdir(), "forge-")); t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (remote: string, tracked = ""): RunGit => async args => {
    if (args[0] === "branch") return "lavoro\n";
    if (args[0] === "config") return tracked;
    if (args[0] === "remote") return args[2] === (tracked || "origin") ? `${remote}\n` : "";
    return `${root}\n`;
  };
  for (const [written, host] of [["git@gitlab.com:a/b.git", "gitlab.com"], ["https://utente@GitLab.ditta.it/a/b", "gitlab.ditta.it"], ["ssh://git@gitlab.ditta.it:2222/a/b.git", "gitlab.ditta.it"], ["/percorso/locale", ""]] as const) assert.equal(remoteHost(written), host);
  assert.equal(await forgeOf(root, {}, git("git@gitlab.com:a/b.git")), "gitlab");
  assert.equal(await forgeOf(root, {}, git("https://github.com/a/gitlab.git")), "github");
  assert.equal(await forgeOf(root, {}, git("https://codice.ditta.it/a/b.git")), "github");
  assert.equal(await forgeOf(root, { GITLAB_HOST: "https://codice.ditta.it" }, git("https://codice.ditta.it/a/b.git")), "gitlab");
  assert.equal(await forgeOf(root, { GH_HOST: "gitlab.ditta.it" }, git("https://gitlab.ditta.it/a/b.git")), "github");
  assert.equal(await forgeOf(root, {}, git("git@gitlab.com:a/b.git", "interno")), "gitlab");
  writeFileSync(join(root, ".gitlab-ci.yml"), "");
  assert.equal(await forgeOf(root, {}, git("https://codice.ditta.it/a/b.git")), "gitlab");
  mkdirSync(join(root, ".github"));
  assert.equal(await forgeOf(root, {}, git("https://codice.ditta.it/a/b.git")), "github");
});

test("new comments of other people are found, without own and automatic ones", async () => {
  const notes = [{ id: 1, author: { id: 5 } }, { id: 2, system: true, author: { id: 5 } }, { id: 3, author: { id: 9 } }];
  assert.deepEqual(await gitlabForge(fakeGlab({ "api projects/:id/merge_requests/7/notes": notes, "api user": { id: 9 } })).comments!("/x", signal, 7), ["1"]);
});
