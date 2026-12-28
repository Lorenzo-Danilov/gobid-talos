import { test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as pause } from "node:timers/promises";
import { monitors } from "../src/core/monitors.js";
import { followPullRequest, pullRequestNews } from "../src/core/pull-request-watch.js";
import { githubForge, PullRequestError, type PullRequest } from "../src/core/pull-requests.js";
import { runtimeEvents } from "../src/core/runtime-events.js";
import { shipInput } from "../src/tui/ship-command.js";
import { pullRequestPanel } from "../src/tui/pull-request-panel.js";
import type { MenuFrame } from "../src/tui/menu-dialogs.js";

const PULL: PullRequest = { number: 7, title: "Prova", url: "https://example.com/7", state: "OPEN", draft: false, branch: "prova", base: "main", review: "REVIEW_REQUIRED", conflicts: false, changedFiles: 1, checks: [{ name: "test", state: "running" }] };
const at = (change: Partial<PullRequest>, comments: readonly string[] = []) => ({ pull: { ...PULL, ...change }, comments });
const RAW = { number: 7, title: "Prova", url: "https://example.com/7", state: "OPEN", mergeable: "MERGEABLE", headRefName: "prova", baseRefName: "main", reviewDecision: "REVIEW_REQUIRED", statusCheckRollup: [{ name: "test", status: "COMPLETED", conclusion: "FAILURE" }] };

test("only what is new since the last look is reported", () => {
  const failed = at({ checks: [{ name: "test", state: "failed" }] }, ["a"]);
  assert.deepEqual(pullRequestNews(undefined, at({}, ["a"])), []);
  assert.deepEqual(pullRequestNews(at({}, ["a"]), failed), [{ change: "checks_failed", checks: ["test"] }]);
  assert.deepEqual(pullRequestNews(failed, failed), []);
  assert.deepEqual(pullRequestNews(failed, at({ checks: failed.pull.checks, conflicts: true, review: "CHANGES_REQUESTED" }, ["a", "b"])), [{ change: "conflicts" }, { change: "changes_requested" }, { change: "comments", count: 1 }]);
  assert.deepEqual(pullRequestNews(failed, at({ checks: [{ name: "test", state: "passed" }], review: "APPROVED" }, ["a"])), [{ change: "ready" }]);
  assert.deepEqual(pullRequestNews(failed, at({ state: "MERGED" })), [{ change: "merged" }]);
});

test("a followed pull request wakes the chat, is listed once and ends when merged", async t => {
  const sessionId = "segui-pr";
  let state = "OPEN";
  t.after(() => { monitors.stopSession(sessionId); runtimeEvents.drain(sessionId); });
  const forge = githubForge(async args => JSON.stringify(args.includes("comments,reviews") ? { comments: [{ id: "mio", viewerDidAuthor: true }], reviews: [] } : { ...RAW, state }));
  const watch = { forge, cwd: "/x", sessionId, number: 7, intervalMs: 10 };
  assert.equal(followPullRequest(watch).id, followPullRequest(watch).id);
  await pause(80);
  assert.deepEqual(runtimeEvents.drain(sessionId).map(event => (event.data as { data: { news: unknown } }).data.news), [[{ change: "checks_failed", checks: ["test"] }]]);
  state = "MERGED";
  await pause(80);
  assert.deepEqual(runtimeEvents.drain(sessionId).map(event => (event.data as { data: { news: unknown } }).data.news), [[{ change: "merged" }]]);
  assert.deepEqual(monitors.list(sessionId).map(entry => [entry.source, entry.status]), [["GitHub #7", "completed"]]);
});

test("a watch that cannot read the service stops and says why, and can be stopped by hand", async t => {
  const sessionId = "segui-pr-errori";
  t.after(() => { monitors.stopSession(sessionId); runtimeEvents.drain(sessionId); });
  followPullRequest({ forge: githubForge(async () => { throw new Error("rete spenta"); }), cwd: "/x", sessionId, number: 7, intervalMs: 1 });
  await pause(100);
  const [event] = runtimeEvents.drain(sessionId);
  assert.match(JSON.stringify(event!.data), /rete spenta/);
  const slow = followPullRequest({ forge: githubForge(async args => JSON.stringify(args.includes("comments,reviews") ? {} : { ...RAW, statusCheckRollup: [] })), cwd: "/x", sessionId, number: 8, intervalMs: 60_000 });
  await pause(20);
  monitors.stop(slow.id, sessionId);
  assert.equal(monitors.list(sessionId).find(entry => entry.id === slow.id)!.status, "stopped");
});

test("the panel starts following and tells Talos what to do", async () => {
  const followed: number[] = [], frame = { signal: new AbortController().signal } as unknown as MenuFrame;
  const pick = (async (options: { options: { label: string }[] }) => options.options.find(option => /Segui|Follow/.test(option.label))) as never;
  const prompt = await pullRequestPanel("/x", frame, githubForge(async args => JSON.stringify(args[1] === "view" ? RAW : [])), pick, (_forge, pull) => { followed.push(pull.number); });
  assert.deepEqual(followed, [7]);
  assert.match(prompt ?? "", /#7/);
});

test("/ship follows an open request at once and waits for one that is not there yet", async t => {
  const sessionId = "ship", signal = new AbortController().signal;
  t.after(() => { monitors.stopSession(sessionId); runtimeEvents.drain(sessionId); });
  let raw: Record<string, unknown> = { ...RAW, state: "MERGED" };
  const forge = githubForge(async args => JSON.stringify(args.includes("comments,reviews") ? {} : raw));
  const fresh = await shipInput("titolo breve", "/x", signal, forge);
  assert.ok("input" in fresh);
  assert.equal(fresh.number, undefined);
  assert.match(fresh.input, /una sola conferma per commit, push e apertura con gh[\s\S]*titolo breve/);
  followPullRequest({ forge, cwd: "/x", sessionId, intervalMs: 10 });
  await pause(50);
  assert.deepEqual(runtimeEvents.drain(sessionId), []);
  raw = RAW;
  await pause(50);
  assert.match(JSON.stringify(runtimeEvents.drain(sessionId)[0]!.data), /GitHub #7.*checks_failed/);
  const open = await shipInput("", "/x", signal, forge);
  assert.ok("input" in open);
  assert.equal(open.number, 7);
  const signedOut = await shipInput("", "/x", signal, githubForge(async () => { throw new PullRequestError("signed-out", ""); }));
  assert.ok("error" in signedOut);
  assert.match(signedOut.error, /gh auth login/);
});

test("waiting for a request that never comes ends quietly", async t => {
  const sessionId = "ship-vuoto";
  t.after(() => { monitors.stopSession(sessionId); });
  followPullRequest({ forge: githubForge(async () => { throw new PullRequestError("none", ""); }), cwd: "/x", sessionId, intervalMs: 5, waitMs: 20 });
  await pause(80);
  assert.deepEqual([monitors.list(sessionId)[0]!.status, runtimeEvents.drain(sessionId).length], ["completed", 0]);
});
