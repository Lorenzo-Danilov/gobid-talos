import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as pause } from "node:timers/promises";
import { monitors } from "../src/core/monitors.js";
import { ruleDecision } from "../src/core/permission-rules.js";
import { followPullRequest } from "../src/core/pull-request-watch.js";
import { shipGuard, shippingCommand } from "../src/core/ship-guard.js";
import { runtimeEvents } from "../src/core/runtime-events.js";
import type { Forge, PullRequest } from "../src/core/pull-requests.js";
import { runShip } from "../src/tui/ship-command.js";

const decide = (name: string, input: Record<string, unknown>) => ruleDecision({ env: { TALOS_NO_GLOBAL_CONFIG: "1", HOME: "/nowhere" }, cwd: "/x", session: {} }, { type: "tool_call", id: "1", name, input });
const bash = (command: string) => decide("bash", { command });
const pull = (state: PullRequest["state"]) => ({ number: 7, state, title: "x", url: "https://github.com/a/b/pull/7", checks: [], review: "", draft: false, conflicts: false }) as unknown as PullRequest;
const forgeWith = (read: () => PullRequest | undefined) => ({ id: "github", service: "GitHub", tool: "gh", sign: "#", branch: async () => read() }) as unknown as Forge;

function chat(t: TestContext, sessionId: string) {
  t.after(() => { monitors.stopSession(sessionId); runtimeEvents.drain(sessionId); });
  return { cwd: "/x", sessionId, signal: new AbortController().signal };
}

test("merging, approving and force pushing are recognized however they are written", () => {
  for (const command of ["gh pr merge 7 --squash", "gh -R a/b pr merge 7", "gh pr review 7 --approve", "gh pr review -a 7", "glab mr merge 7", "glab mr approve 7", "gh api -X PUT repos/a/b/pulls/7/merge",
    "gh api graphql -f query='mutation{mergePullRequest(input:{})}'", "git push --force", "git push -f origin x", "git push -uf origin x", "git push --force-with-lease", "git push origin +x", "git -C sub push --mirror",
    "npm test && gh pr merge 7", "bash -c 'gh pr merge 7'", "echo $(gh pr merge 7)", "sudo /usr/bin/gh pr merge 7", "gh pr \"merge\" 7"]) assert.equal(shippingCommand(command), "deny", command);
  for (const command of ["python3 -c \"import os; os.system('gh pr merge 7')\"", "gh pr $A 7", "gh alias set m 'pr merge'", "git -c alias.p='push -f' p", "git push origin HEAD:main", "bash <<E\ngh pr merge 7\nE"])
    assert.equal(shippingCommand(command), "ask", command);
  for (const command of ["git push", "git push -u origin lavoro", "git push --follow-tags", "gh pr create --title x --body 'pronta'", "gh pr view 7 --json mergeable,mergeStateStatus", "gh pr checks 7", "gh pr comment 7 --body ok", "gh pr review 7 --comment -b ok",
    "git merge origin/main", "git commit -m \"$(cat <<'E'\nfix: testo\nE\n)\"", "git stash push -m x", "npm test"]) assert.equal(shippingCommand(command), "none", command);
});

test("/ship blocks those actions for every tool until /ship stop", async t => {
  const run = chat(t, "ship-stop"), forge = forgeWith(() => pull("OPEN"));
  assert.equal(bash("gh pr merge 7"), "none");
  const started = await runShip("", { ...run, forge });
  assert.ok("input" in started);
  assert.equal(bash("gh pr merge 7"), "deny");
  assert.equal(bash("git push"), "none");
  assert.equal(decide("mcp__github__merge_pull_request", {}), "deny");
  assert.equal(decide("mcp__github__pull_request_review_write", { event: "APPROVE" }), "deny");
  assert.equal(decide("mcp__gitlab__create_merge_request", {}), "none");
  assert.equal(decide("web_fetch", { url: "https://api.github.com/repos/a/b/pulls/7/merge", method: "PUT" }), "deny");
  const stopped = await runShip(" Stop ", run);
  assert.ok("notice" in stopped && !("input" in stopped));
  assert.equal(bash("gh pr merge 7"), "none");
  assert.deepEqual(monitors.list(run.sessionId).map(item => item.status), ["stopped"]);
  const again = await runShip("stop", run);
  assert.match("notice" in again ? again.notice : "", /non è attivo|not active/);
});

test("the block ends by itself once the followed request is merged, also when it was opened later", async t => {
  const run = chat(t, "ship-fine");
  let current: PullRequest | undefined;
  const forge = forgeWith(() => current), started = followPullRequest({ forge, cwd: "/x", sessionId: run.sessionId, intervalMs: 5 });
  shipGuard.start(run.sessionId, { monitorId: started.id });
  await pause(20); assert.equal(bash("gh pr merge 7"), "deny");
  current = pull("OPEN"); await pause(30); assert.equal(bash("gh pr merge 7"), "deny");
  current = pull("MERGED"); await pause(30); assert.equal(bash("gh pr merge 7"), "none");
});
