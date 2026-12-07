import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import type { SpawnAgentSpec, ToolContext, ToolHandlerOutput } from "../src/core/types.js";
import { createToolRegistry } from "../src/core/bootstrap.js";
import { KingdomBus } from "../src/gobidgroup/kingdom-bus.js";
import { PersistentKingdomChannel, resolveKingdomBus } from "../src/gobidgroup/kingdom-channel.js";
import { disjointAreas } from "../src/gobidgroup/kingdom.js";
import { scheduleTeam } from "../src/gobidgroup/team-scheduler.js";
import { forgetTeam, pendingMembers, registerTeam, teamByKingdom, updateTeamMember } from "../src/gobidgroup/team-session.js";
import { GobidGroupPlanStore } from "../src/gobidgroup/plan-store.js";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "talos-coordination-"));
  const sessionId = basename(dir);
  const registry = createToolRegistry({});
  const ctx: ToolContext = { cwd: dir, sessionDir: dir, sessionId, signal: new AbortController().signal, confirm: async () => true, tools: registry };
  t.after(() => { forgetTeam(sessionId, sessionId); rmSync(dir, { recursive: true, force: true }); });
  return { dir, id: sessionId, ctx,
    call: async (name: string, args: Record<string, unknown> = {}, context = ctx) => {
      const result = await registry.get(name)!.handler(args, context);
      return typeof result === "string" ? { output: result } : result as ToolHandlerOutput;
    },
    team: (work: Promise<string>) => registerTeam({ id: sessionId, sessionId, members: [
      { slug: "api", role: "backend", mandate: "Implementa API" },
      { slug: "ui", role: "frontend", mandate: "Implementa UI" },
    ], work, at: Date.now() }),
  };
}

test("filtered mail receipts preserve unrelated and later messages across processes", (t) => {
  const h = setup(t);
  for (const bus of [new KingdomBus(), new PersistentKingdomChannel(h.dir)]) {
    bus.post("k", "ui", "lead", "domanda UI", 1);
    bus.post("k", "api", "lead", "API pronta", 2);
    bus.post("k", "ui", null, "nota condivisa", 3);
    assert.deepEqual(bus.peekInbox("k", "lead").map(message => message.text), ["domanda UI", "API pronta", "nota condivisa"]);
    assert.deepEqual(bus.inbox("k", "lead", (message) => message.from === "api").map((message) => message.text), ["API pronta"]);
    const reader = bus instanceof PersistentKingdomChannel ? new PersistentKingdomChannel(h.dir) : bus;
    assert.deepEqual(reader.peekInbox("k", "lead").map(message => message.text), ["domanda UI", "nota condivisa"]);
    assert.deepEqual(reader.inbox("k", "lead").map((message) => message.text), ["domanda UI", "nota condivisa"]);
    assert.deepEqual(reader.inbox("k", "lead"), []);
    assert.deepEqual(reader.peekInbox("k", "lead"), []);
    assert.deepEqual(reader.inbox("k", "api").map((message) => message.text), ["nota condivisa"]);
  }
});

test("team_wait filtering does not swallow another collaborator's question", async (t) => {
  const h = setup(t);
  const work = deferred<string>();
  h.team(work.promise);
  const bus = resolveKingdomBus(process.env, h.dir);
  bus.post(h.id, "ui", "orchestratore", "quale colore?", 1);
  bus.post(h.id, "api", "orchestratore", "API pronta", 2);
  assert.match((await h.call("team_wait", { from: "API", contains: "pronta", timeout_s: 1 })).output!, /API pronta/);
  assert.match((await h.call("team_inbox")).output!, /quale colore/);
  assert.equal((await h.call("team_inbox")).output, "niente di nuovo");
  work.resolve("ok");
  await work.promise;
});

test("nested collaborators address queued siblings and wait for replies using their real task IDs", async (t) => {
  const h = setup(t);
  const work = deferred<string>(); h.team(work.promise);
  const first = { ...h.ctx, kingdom: { id: h.id, self: "api/T01", peers: ["api", "api/T01", "api/T02"] } };
  const second = { ...first, kingdom: { ...first.kingdom, self: "api/T02" } };
  assert.match((await h.call("team_say", { to: "T02", text: "contratto pronto" }, first)).output!, /api\/T02/);
  assert.match((await h.call("team_wait", { from: "t01", timeout_s: 1 }, second)).output!, /contratto pronto/);
  assert.equal((await h.call("team_say", { to: "missing", text: "domanda" }, first)).isError, true);
  work.resolve("ok"); await work.promise;
});

test("live reports show individual outcomes and both wait tools honor cancellation", async (t) => {
  const h = setup(t);
  const work = deferred<string>();
  h.team(work.promise);
  updateTeamMember(h.id, "api", { status: "completed", summary: "API testata" });
  updateTeamMember(h.id, "ui", { status: "running" });
  assert.deepEqual(pendingMembers(teamByKingdom(h.id)!), ["ui"]);
  assert.match((await h.call("team_report")).output!, /api\] completed: API testata/);
  const controller = new AbortController();
  const context = { ...h.ctx, signal: controller.signal };
  const waits = [h.call("team_wait", { timeout_s: 60 }, context), h.call("team_report", { wait: true, timeout_s: 60 }, context)];
  const start = Date.now();
  controller.abort();
  for (const result of await Promise.all(waits)) assert.match(result.output!, /interrotta/);
  assert.ok(Date.now() - start < 1000);
  updateTeamMember(h.id, "ui", { status: "failed", error: "test visuale fallito" });
  work.resolve("report finale");
  await work.promise;
  assert.equal(teamByKingdom(h.id)?.failed, true);
  assert.match((await h.call("team_report")).output!, /terminata con errori/);
});

test("engagement rejects malformed graphs before approval or spawning", async (t) => {
  const h = setup(t);
  let effects = 0;
  const ctx = { ...h.ctx, confirm: async () => { effects++; return true; }, spawnKingdom: async () => { effects++; return "started"; } };
  for (const members of [
    [null], [{ slug: "a", mandate: "x" }, { slug: "A", mandate: "y" }],
    [{ slug: "a", mandate: "x", after: ["missing"] }],
    [{ slug: "a", mandate: "x", after: ["b"] }, { slug: "b", mandate: "y", after: ["a"] }],
    [{ slug: "a", mandate: "x", area: ["src/**"] }], [{ slug: "a", mandate: "x", effort: "invalid" }],
  ]) assert.equal((await h.call("team_engage", { members }, ctx)).isError, true);
  assert.equal(effects, 0);
});

test("assignments retain castle/task ownership and inherit plan dependencies", async (t) => {
  const h = setup(t);
  const ctx = { ...h.ctx, sessionId: "owner" };
  const store = GobidGroupPlanStore.open(h.dir, "owner");
  store.setCastle("api", "Backend", ["Endpoint", "Test"]);
  store.setCastle("ui", "Frontend", ["Client"], "api");
  let assigned: readonly SpawnAgentSpec[] = [];
  const context = { ...ctx, spawnKingdom: async (members: readonly SpawnAgentSpec[]) => { assigned = members; return "started"; } };
  const result = await h.call("team_engage", { members: [
    { slug: "API Worker", castle: "api", area: ["src/tmp/../api"] },
    { slug: "UI Worker", castle: "ui" },
  ] }, context);
  assert.equal(result.isError, undefined);
  assert.deepEqual(assigned[0]?.tasks, ["T01", "T02"]);
  assert.deepEqual(assigned[0]?.area, ["src/api"]);
  assert.deepEqual(assigned[1]?.after, ["api-worker"]);
  assert.match(assigned[0]?.goal ?? "", /Endpoint/);
  assert.equal((await h.call("team_engage", { members: [
    { slug: "one", castle: "api", tasks: ["T01"] }, { slug: "two", castle: "api", tasks: ["0"] },
  ] }, context)).isError, true);
  assert.equal((await h.call("team_engage", { members: [
    { slug: "partial", castle: "api", tasks: ["T01"] }, { slug: "dependent", castle: "ui" },
  ] }, context)).isError, true, "an unfinished prerequisite task must also have an owner");
  assert.equal((await h.call("team_engage", { members: [{ slug: "escape", castle: "api", tasks: ["T02"] }] },
    { ...context, planCastle: "api", planTasks: ["T01"] })).isError, true);
});

test("duplicate concurrent engagements cannot start a second team", async (t) => {
  const h = setup(t);
  const approval = deferred<boolean>();
  let spawns = 0;
  const ctx = { ...h.ctx, confirm: () => approval.promise, spawnKingdom: async () => { spawns++; return "ok"; } };
  const first = h.call("team_engage", { members: [{ slug: "a", mandate: "x" }] }, ctx);
  const second = await h.call("team_engage", { members: [{ slug: "b", mandate: "y" }] }, ctx);
  assert.equal(second.isError, true);
  approval.resolve(true);
  await first;
  assert.equal(spawns, 1);
});

test("scheduler unlocks dependencies without waiting for unrelated slow work", async () => {
  const fast = deferred<{ ok: boolean }>();
  const slow = deferred<{ ok: boolean }>();
  const childStarted = deferred<boolean>();
  const started: string[] = [];
  const members = [
    { slug: "child", goal: "child", after: ["fast"] },
    { slug: "slow", goal: "slow" }, { slug: "fast", goal: "fast" },
  ];
  const work = scheduleTeam({ members, concurrency: 2, signal: new AbortController().signal,
    compatible: () => true, failure: (_member, error) => ({ ok: false, error }),
    run: async (member) => {
      started.push(member.slug);
      if (member.slug === "fast") return fast.promise;
      if (member.slug === "slow") return slow.promise;
      childStarted.resolve(true); return { ok: true };
    },
  });
  await Promise.resolve();
  assert.deepEqual(started, ["slow", "fast"]);
  fast.resolve({ ok: true });
  await childStarted.promise;
  assert.deepEqual(started, ["slow", "fast", "child"]);
  slow.resolve({ ok: true });
  assert.ok((await work).every((result) => result.ok));
});

test("failed dependencies and aborted queues never start their dependents", async () => {
  const started: string[] = [];
  const controller = new AbortController();
  const members = [{ slug: "last", goal: "z", after: ["middle"] }, { slug: "middle", goal: "y", after: ["first"] }, { slug: "first", goal: "x" }];
  const options = { members, concurrency: 3, signal: controller.signal, compatible: () => true,
    failure: (member: SpawnAgentSpec, error: string) => ({ ok: false, error, slug: member.slug }),
    run: async (member: SpawnAgentSpec) => { started.push(member.slug); return { ok: false }; },
  };
  const reports = await scheduleTeam(options);
  assert.deepEqual(started, ["first"]);
  assert.ok(reports.every((report) => !report.ok));
  controller.abort(); started.length = 0;
  await scheduleTeam(options);
  assert.deepEqual(started, []);
});

test("overlapping areas serialize only the conflicting workers", async () => {
  const gate = deferred<{ ok: boolean }>();
  const nextStarted = deferred<boolean>();
  const started: string[] = [];
  const members = [
    { slug: "api1", goal: "x", area: ["src/api"] },
    { slug: "api2", goal: "y", area: ["src/tmp/../api"] },
    { slug: "ui", goal: "z", area: ["src/ui"] },
  ];
  const work = scheduleTeam({ members, concurrency: 3, signal: new AbortController().signal,
    compatible: (a, b) => disjointAreas([a, b]).disjoint, failure: () => ({ ok: false }),
    run: async (member) => { started.push(member.slug); if (member.slug === "api1") return gate.promise;
      if (member.slug === "api2") nextStarted.resolve(true); return { ok: true }; },
  });
  await Promise.resolve();
  assert.deepEqual(started, ["api1", "ui"]);
  gate.resolve({ ok: true }); await nextStarted.promise; await work;
  assert.equal(disjointAreas([{ slug: "all", goal: "all", area: ["."] }, members[2]!]).disjoint, false);
});
