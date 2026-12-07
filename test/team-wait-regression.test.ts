import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { registerTeam, forgetTeam, waitForTeamChange, updateTeamMember } from "../src/gobidgroup/team-session.js";
import { teamReportTool, teamWaitTool } from "../src/tools/team-tools.js";
import type { ToolContext, ToolHandlerOutput } from "../src/core/types.js";

const context = (signal = new AbortController().signal): ToolContext => ({
  cwd: process.cwd(), sessionId: "wait-regression", signal, confirm: async () => true,
});
const members = [{ slug: "worker", role: "worker", mandate: "verify", status: "running" as const }];
const register = (id: string, at: number) => registerTeam({ id, at, members, sessionId: "wait-regression", work: new Promise(() => {}) });

test("team guard: elapsed time alone does not wake the model", async t => {
  const team = register("quiet", 1);
  const controller = new AbortController();
  const realNow = Date.now;
  t.after(() => { Date.now = realNow; controller.abort(); forgetTeam(team.sessionId, team.id); });
  let now = realNow();
  Date.now = () => now;
  let settled = false;
  const waiting = waitForTeamChange(team, controller.signal, () => false).then(() => { settled = true; });
  now += 31_000;
  await delay(150);
  assert.equal(settled, false, "the old 30-second deadline must not generate a provider request");
  updateTeamMember(team.id, "worker", { status: "completed" });
  await waiting;
});

for (const reason of ["abort", "timeout"] as const) {
  test(`team_report: ${reason} preserves the explicitly requested team`, async t => {
    register("requested", 1);
    register("newer", 2);
    const controller = new AbortController();
    t.after(() => { controller.abort(); for (const id of ["requested", "newer"]) forgetTeam("wait-regression", id); });
    const waiting = teamReportTool.handler({ team_id: "requested", wait: true, timeout_s: 1 }, context(controller.signal));
    if (reason === "abort") controller.abort();
    const result = await waiting as ToolHandlerOutput;
    assert.equal(result.structuredContent?.["team_id"], "requested");
  });
}

for (const tool of [teamWaitTool, teamReportTool]) {
  test(`${tool.name}: user input interrupts a wait without cancelling the team`, async t => {
    const team = register("user-input", 1);
    const controller = new AbortController();
    const fallback = setTimeout(() => controller.abort(), 500);
    t.after(() => { clearTimeout(fallback); controller.abort(); forgetTeam(team.sessionId, team.id); });
    const result = await tool.handler({ wait: true, timeout_s: 60 }, { ...context(controller.signal), waitInterrupted: () => true });
    assert.equal(controller.signal.aborted, false, "new user input must release the tool without requiring Stop");
    assert.match(typeof result === "string" ? result : result.output!, /interrott/);
    assert.equal(team.done, false);
  });
}

test("team_report: a newer team finishing cannot replace the team being awaited", async t => {
  let finish!: (report: string) => void;
  const work = new Promise<string>(resolve => { finish = resolve; });
  const team = registerTeam({ id: "original", at: 1, members, sessionId: "wait-regression", work });
  const controller = new AbortController();
  t.after(() => {
    controller.abort(); finish("cleanup");
    for (const id of ["original", "replacement"]) forgetTeam(team.sessionId, id);
  });
  let settled = false;
  const pending = teamReportTool.handler({ wait: true, timeout_s: 5 }, context(controller.signal))
    .then(result => { settled = true; return result as ToolHandlerOutput; });
  registerTeam({ id: "replacement", at: 2, members, sessionId: team.sessionId, work: Promise.resolve("other result") });
  await delay(300);
  assert.equal(settled, false);
  finish("original result");
  const result = await pending;
  assert.equal(result.structuredContent?.["team_id"], "original");
  assert.match(result.output!, /original result/);
});
