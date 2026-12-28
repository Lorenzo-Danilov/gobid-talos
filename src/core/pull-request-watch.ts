import { setTimeout as wait } from "node:timers/promises";
import { errorText } from "./values.js";
import { shipGuard } from "./ship-guard.js";
import { monitors, type MonitorStatus } from "./monitors.js";
import type { Forge, PullRequest } from "./pull-requests.js";

export const PULL_REQUEST_WATCH_MS = 60_000;
export const PULL_REQUEST_WAIT_MS = 60 * 60_000;
const MAX_FAILURES = 5;

export interface PullRequestSnapshot { readonly pull: PullRequest; readonly comments: readonly string[] }
export interface PullRequestNews { readonly change: "checks_failed" | "conflicts" | "changes_requested" | "comments" | "ready" | "merged" | "closed"; readonly checks?: readonly string[]; readonly count?: number }

const failedChecks = (pull: PullRequest): readonly string[] => pull.checks.filter(check => check.state === "failed").map(check => check.name);
const isReady = (pull: PullRequest): boolean => !pull.draft && !pull.conflicts && !failedChecks(pull).length && !pull.checks.some(check => check.state === "running") && !["CHANGES_REQUESTED", "REVIEW_REQUIRED"].includes(pull.review);

export function pullRequestNews(before: PullRequestSnapshot | undefined, now: PullRequestSnapshot): readonly PullRequestNews[] {
  if (now.pull.state === "MERGED") return [{ change: "merged" }];
  if (now.pull.state === "CLOSED") return [{ change: "closed" }];
  const known = new Set(before ? failedChecks(before.pull) : []), checks = failedChecks(now.pull).filter(name => !known.has(name));
  const read = new Set(before?.comments ?? now.comments), fresh = now.comments.filter(id => !read.has(id)).length;
  return [
    ...(checks.length ? [{ change: "checks_failed" as const, checks: checks.slice(0, 20) }] : []),
    ...(now.pull.conflicts && !before?.pull.conflicts ? [{ change: "conflicts" as const }] : []),
    ...(now.pull.review === "CHANGES_REQUESTED" && before?.pull.review !== "CHANGES_REQUESTED" ? [{ change: "changes_requested" as const }] : []),
    ...(fresh ? [{ change: "comments" as const, count: fresh }] : []),
    ...(isReady(now.pull) && !(before && isReady(before.pull)) ? [{ change: "ready" as const }] : []),
  ];
}

export interface PullRequestWatch { readonly forge: Forge; readonly cwd: string; readonly sessionId: string; readonly number?: number; readonly intervalMs?: number; readonly waitMs?: number }

export function followPullRequest({ forge, cwd, sessionId, number, intervalMs = PULL_REQUEST_WATCH_MS, waitMs = PULL_REQUEST_WAIT_MS }: PullRequestWatch): MonitorStatus {
  const nameOf = (target: number): string => `${forge.service} ${forge.sign}${target}`, startedAt = Date.now();
  const status = monitors.follow(sessionId, number === undefined ? `${forge.service} /ship` : nameOf(number), async (emit, signal) => {
    await Promise.resolve();
    let before: PullRequestSnapshot | undefined, failures = 0, target = number;
    while (!signal.aborted) {
      try {
        const pull = await forge.branch(cwd, signal, target);
        if (target === undefined && pull?.state === "OPEN") { target = pull.number; shipGuard.found(sessionId, status.id, target); }
        if (target !== undefined) {
          if (!pull) throw new Error("richiesta non trovata");
          const now = { pull, comments: await forge.comments?.(cwd, signal, target) ?? [] }, news = pullRequestNews(before, now);
          if (news.length) emit({ pullRequest: nameOf(target), url: pull.url, news });
          if (news.some(item => item.change === "merged" || item.change === "closed")) { shipGuard.finished(sessionId, target); return; }
          before = now;
        } else if (Date.now() - startedAt >= waitMs) return;
        failures = 0;
      } catch (error) {
        if (signal.aborted) return;
        failures += 1;
        if (failures >= MAX_FAILURES) { emit({ pullRequest: target === undefined ? forge.service : nameOf(target), stopped: errorText(error).slice(0, 500) }); return; }
      }
      await wait(intervalMs, undefined, { signal, ref: false }).catch(() => {});
    }
  });
  return status;
}
