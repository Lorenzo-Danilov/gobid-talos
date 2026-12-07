import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { Harness } from "../src/core/bootstrap.js";
import { createToolRegistry } from "../src/core/bootstrap.js";
import { buildConfig } from "../src/core/config.js";
import { runTurn, type AgentDeps } from "../src/core/agent.js";
import { Session } from "../src/core/session.js";
import { backgroundManager } from "../src/core/background.js";
import type { AgentEvent, ModelTurn, Provider, ToolCallPart } from "../src/core/types.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { runKingdomWarm } from "../src/gobidgroup/kingdom.js";
import { kingdomLive } from "../src/gobidgroup/kingdom-live.js";
import { createUserInbox } from "../src/core/user-inbox.js";
import { getEventListeners } from "node:events";
import { runKingdomForHost } from "../src/gobidgroup/kingdom-run.js";
import { launchGranularKingdom } from "../src/gobidgroup/granular-kingdom.js";
import { GobidGroupPlanStore } from "../src/gobidgroup/plan-store.js";
import { forgetTeam, registerTeam, teamForSession, waitForTeamChange } from "../src/gobidgroup/team-session.js";
import { resolveKingdomBus } from "../src/gobidgroup/kingdom-channel.js";
import { SessionUsageState } from "../src/tui/session-usage.js";
import { WorkspaceSession } from "../src/core/workspace-sessions.js";
import { CostTracker } from "../src/tui/cost-tracker.js";
import { ReviewStore } from "../src/tui/review-store.js";
import { workerFooter } from "../src/tui/session-controls.js";
import { makeTheme } from "../src/tui/branding.js";
import { plainText } from "../src/tui/terminal-text.js";

function fixture(t: TestContext, provider: Provider, overrides: NodeJS.ProcessEnv = {}) {
  const root = mkdtempSync(join(tmpdir(), "talos-team-runtime-"));
  const env = { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_COMPACTION: "0", TALOS_MAX_COMPLETION_REPAIRS: "0", ...overrides };
  const config = buildConfig({ cwd: root, model: "fake/m", env });
  const session = Session.create(config.sessionDir, basename(root));
  const tools = createToolRegistry({ TALOS_TOOL_PROFILE: "standard" });
  const providers = new ProviderRegistry(); providers.register(provider);
  const harness = { config, session, tools, providers, env } as Harness;
  t.after(() => { const team = teamForSession(session.id); if (team) forgetTeam(session.id, team.id); rmSync(root, { recursive: true, force: true }); });
  return { root, harness, config, session, tools, provider,
    deps: { config, session, tools, provider, confirm: async () => true, env } as AgentDeps,
    store: () => GobidGroupPlanStore.open(config.sessionDir, session.id),
  };
}

const end = (text = "Verificato"): ModelTurn => ({ text, stopReason: "end", toolCalls: [] });
const call = (name: string, input: Record<string, unknown>, id = name): ToolCallPart => ({ type: "tool_call", name, input, id });
const use = (...toolCalls: ToolCallPart[]): ModelTurn => ({ text: "", stopReason: "tool_use", toolCalls });

test("host: usage del collaboratore arriva al totale persistito della chat principale", async t => {
  const h = fixture(t, { id: "fake", models: ["m"], complete: async () => ({ ...end(),
    usage: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 20 } }) });
  const stats = new SessionUsageState(new CostTracker(() => ({ inputCost: 0, outputCost: 0, totalCost: 0, known: false })));
  stats.restore(h.config.sessionDir, h.session.id);
  await runKingdomForHost({ harness: h.harness, signal: new AbortController().signal, confirm: async () => true,
    castles: [{ slug: "api", goal: "Verifica locale" }], env: { TALOS_KINGDOM_WORKTREE: "0" },
    sink: event => { if (event.type === "usage") stats.observe(event); } });
  assert.equal(stats.cost.snapshot().totalProviderTokens, 35);
  assert.equal(stats.cost.snapshot().totalTurns, 1);
  stats.restore(h.config.sessionDir, h.session.id);
  assert.equal(stats.cost.snapshot().totalProviderTokens, 35);
});

for (const mode of ["host", "nested"] as const) {
  test(`${mode} collaborators can ask the user and receive the real answer`, async (t) => {
    let calls = 0;
    let question = "";
    const h = fixture(t, { id: "fake", models: ["m"], async complete(request) {
      if (calls++ === 0) {
        assert.ok(request.tools.some((tool) => tool.name === "ask_user"));
        return use(call("ask_user", { question: "Ambiente di destinazione?", options: ["Staging", "Produzione"] }));
      }
      const output = request.messages.flatMap((message) => message.content.filter((part) => part.type === "tool_result")).map((part) => part.output).join("\n");
      assert.match(output, /risposta utente: Staging/);
      return end("Requisito chiarito: Staging");
    } });
    const options = { harness: h.harness, signal: new AbortController().signal, confirm: async () => true,
      ask: async (text: string) => { question = text; return "Staging"; },
    };
    if (mode === "host") {
      const report = await runKingdomForHost({ ...options, castles: [{ slug: "api", goal: "Chiarisci ambiente" }], sink: () => {}, env: { TALOS_KINGDOM_WORKTREE: "0" } });
      assert.match(report, /Staging/);
      assert.match(question, /^\[api\]/);
    } else {
      const report = await launchGranularKingdom({ ...options, kingdomId: h.session.id, castleSlug: "api", units: [{ id: "environment", goal: "Chiarisci ambiente" }] });
      assert.equal(report.ok, true);
      assert.match(question, /^\[api\/environment\]/);
    }
    assert.equal(calls, 2);
  });
}

test("nested teams respect shared areas and inherited tool restrictions", async (t) => {
  const active = new Set<string>();
  let maxActive = 0;
  const h = fixture(t, { id: "fake", models: ["m"], async complete(request) {
    const text = JSON.stringify(request.messages);
    const id = /UNITA' ([^\]]+)/.exec(text)![1]!;
    const area = id.startsWith("a") ? "a" : "b";
    assert.equal(active.has(area), false, "overlapping areas must not run together");
    active.add(area); maxActive = Math.max(maxActive, active.size);
    assert.equal(request.tools.some((tool) => tool.name === "bash"), false, "children inherit their parent's denied tools");
    if (id === "a1") assert.equal(request.tools.some((tool) => tool.name === "write_file"), false);
    await delay(15); active.delete(area);
    return end(`${id} verificato`);
  } });
  const report = await launchGranularKingdom({ harness: { ...h.harness, tools: h.tools.scoped({ deny: ["bash"] }) },
    kingdomId: h.session.id, castleSlug: "parent", signal: new AbortController().signal, confirm: async () => true,
    concurrency: 3, units: ["a1", "a2", "b"].map((id) => ({ id, goal: id,
      assignment: { slug: id, goal: id, area: [id.startsWith("a") ? "src/a" : "src/b"], ...(id === "a1" ? { tools: { deny: ["write_file"] } } : {}) },
    })),
  });
  assert.equal(report.ok, true, JSON.stringify(report));
  assert.equal(maxActive, 2);
});

test("nested runtime failures block dependents and remain failures in the team report", async (t) => {
  let calls = 0;
  const h = fixture(t, { id: "fake", models: ["m"], async complete() { calls++; return { text: "errore simulato", toolCalls: [], stopReason: "error" }; } });
  const report = await launchGranularKingdom({ harness: h.harness, kingdomId: h.session.id, castleSlug: "parent",
    signal: new AbortController().signal, confirm: async () => true,
    units: [{ id: "first", goal: "Fallisce" }, { id: "next", goal: "Dipende", deps: ["first"] }],
  });
  assert.equal(report.ok, false);
  assert.equal(report.failed, 1);
  assert.equal(report.skipped, 1);
  assert.equal(calls, 1);
});

test("nested task assignments and prerequisite reports reach the actual assignee", async (t) => {
  const calls = new Map<string, number>();
  const h = fixture(t, { id: "fake", models: ["m"], async complete(request) {
    const text = JSON.stringify(request.messages);
    const id = /UNITA' ([^\]]+)/.exec(text)![1]!;
    if (id === "source") return end("Contratto verificato: versione 7");
    assert.match(text, /PREREQUISITI_COMPLETATI[\s\S]*versione 7/);
    const index = calls.get(id) ?? 0; calls.set(id, index + 1);
    if (!index) return use(call("gobidgroup_mark", { task: "T02", status: "running" }));
    if (index === 1) return use(call("write_file", { path: "consumer.txt", content: "versione 7" }));
    if (index === 2) return use(call("gobidgroup_mark", { task: "T02" }));
    return end("Contratto verificato in consumer.txt");
  } });
  h.store().setCastle("shared", "Piano", ["Task del parent", "Task consumer"]);
  const report = await launchGranularKingdom({ harness: h.harness, kingdomId: h.session.id, castleSlug: "parent",
    planStoreId: h.session.id, signal: new AbortController().signal, confirm: async () => true,
    units: [{ id: "source", goal: "Prepara contratto" }, { id: "consumer", goal: "Verifica", deps: ["source"],
      assignment: { slug: "consumer", goal: "Verifica", castle: "shared", tasks: ["T02"] } }],
  });
  assert.equal(report.ok, true, JSON.stringify(report));
  assert.equal(h.store().castle("shared")!.tasks[0]!.status, "pending");
  assert.equal(h.store().castle("shared")!.tasks[1]!.status, "completed");
});

test("worktree dependents receive committed prerequisite files and their handoff", { timeout: 30_000 }, async (t) => {
  let producerFinished = false;
  let observed = false;
  const calls = new Map<string, number>();
  const provider: Provider = { id: "fake", models: ["m"], async complete(request) {
    const texts = request.messages.flatMap((message) => message.content.map((part) => part.type === "text" ? part.text : "")).join("\n");
    const name = /\[COLLABORATORE ([^\]]+)\]/.exec(texts)?.[1] ?? "";
    const turn = calls.get(name) ?? 0; calls.set(name, turn + 1);
    if (name === "producer") {
      if (!turn) return use(call("write_file", { path: "contract.txt", content: "contract-v1" }));
      producerFinished = true; return end("contract.txt contiene contract-v1; pronto per consumer");
    }
    assert.equal(name, "consumer");
    assert.equal(producerFinished, true, "consumer cannot start before producer completes");
    assert.match(texts, /PREREQUISITI_COMPLETATI[\s\S]*contract-v1/);
    if (!turn) return use(call("read_file", { path: "contract.txt" }));
    const output = request.messages.flatMap((message) => message.content.filter((part) => part.type === "tool_result")).map((part) => part.output).join("\n");
    assert.match(output, /contract-v1/); observed = true;
    return end("Contratto verificato nel worktree consumer");
  } };
  const h = fixture(t, provider);
  const git = (...args: string[]) => execFileSync("git", args, { cwd: h.root, windowsHide: true, stdio: "pipe" });
  git("init", "-b", "main"); git("config", "user.name", "Talos Test"); git("config", "user.email", "talos-test@example.invalid");
  writeFileSync(join(h.root, "README.md"), "fixture\n"); git("add", "README.md"); git("commit", "-m", "fixture");
  const reports = await runKingdomWarm({ harness: h.harness, kingdomId: basename(h.root),
    castles: [{ slug: "consumer", goal: "Verifica contratto", after: ["producer"] }, { slug: "producer", goal: "Crea contratto" }],
    concurrency: 2, worktree: true, confirm: async () => true, signal: new AbortController().signal,
  });
  assert.ok(reports.every((report) => report.ok), JSON.stringify(reports));
  assert.equal(observed, true);
  assert.equal(readFileSync(join(h.root, "contract.txt"), "utf8"), "contract-v1");
});

test("partial assignments share a castle without completing or charging a peer's tasks", async (t) => {
  const calls = new Map<string, number>();
  const h = fixture(t, { id: "fake", models: ["m"], async complete(request) {
    const text = request.messages.flatMap((message) => message.content.map((part) => part.type === "text" ? part.text : "")).join("\n");
    const name = /\[COLLABORATORE ([^\]]+)\]/.exec(text)?.[1] ?? "";
    const index = calls.get(name) ?? 0; calls.set(name, index + 1);
    const task = name === "first" ? "T01" : "T02";
    if (!index) return use(call("gobidgroup_mark", { task, status: "running" }));
    if (index === 1) return use(call("write_file", { path: `${name}.txt`, content: name }));
    if (index === 2) return use(call("gobidgroup_mark", { task }));
    return end(`${name}.txt verificato`);
  } });
  h.store().setCastle("shared", "Shared plan", ["First", "Second"]);
  const reports = await runKingdomWarm({ harness: h.harness, kingdomId: basename(h.root),
    castles: [
      { slug: "first", castle: "shared", tasks: ["T01"], goal: "First", area: ["first.txt"] },
      { slug: "second", castle: "shared", tasks: ["T02"], goal: "Second", area: ["second.txt"] },
    ], concurrency: 2, worktree: false, confirm: async () => true, signal: new AbortController().signal,
  });
  assert.ok(reports.every((report) => report.ok), JSON.stringify(reports));
  const tasks = h.store().castle("shared")!.tasks;
  assert.ok(tasks.every((task) => task.status === "completed"));
  assert.match(tasks[0]!.evidence?.join("\n") ?? "", /first.txt/);
  assert.doesNotMatch(tasks[0]!.evidence?.join("\n") ?? "", /second.txt/);
  assert.match(tasks[1]!.evidence?.join("\n") ?? "", /second.txt/);
});

test("detached host exposes real member progress and preserves failures", async (t) => {
  let finish!: () => void;
  const gate = new Promise<void>((resolve) => { finish = resolve; });
  const h = fixture(t, { id: "fake", models: ["m"], async complete(request) {
    const text = JSON.stringify(request.messages);
    if (text.includes("COLLABORATORE slow")) { await gate; return { text: "errore simulato", toolCalls: [], stopReason: "error" }; }
    return end("fast completato");
  } });
  const result = await runKingdomForHost({ harness: h.harness, castles: [
    { slug: "slow", goal: "Slow", area: ["slow"] }, { slug: "fast", goal: "Fast", area: ["fast"] },
  ], signal: new AbortController().signal, confirm: async () => true, sink: () => {}, detach: true,
    env: { TALOS_KINGDOM_WORKTREE: "0" },
  });
  assert.match(result, /Squadra al lavoro/);
  let team = teamForSession(h.session.id)!;
  for (let i = 0; i < 10 && team.members.find((member) => member.slug === "fast")?.status !== "completed"; i++) {
    await waitForTeamChange(team, new AbortController().signal, () => false);
    team = teamForSession(h.session.id)!;
  }
  assert.equal(team.members.find((member) => member.slug === "fast")?.status, "completed");
  assert.equal(team.done, false);
  finish(); await team.work;
  assert.equal(teamForSession(h.session.id)?.failed, true);
});

test("the main agent waits for an engaged team before delivering a final result", async (t) => {
  let finish!: (text: string) => void;
  const work = new Promise<string>((resolve) => { finish = resolve; });
  let calls = 0;
  const h = fixture(t, { id: "fake", models: ["m"], async complete(request) {
    if (calls++ === 0) return use(call("team_engage", { members: [{ slug: "worker", mandate: "Verifica" }] }));
    if (calls === 2) { setTimeout(() => finish("Verifica riuscita"), 10); return end("Team avviato"); }
    assert.match(request.turnContext ?? "", /TALOS_TEAM_GUARD/);
    assert.equal(teamForSession(h.session.id)?.done, true);
    return end("Risultato del team verificato");
  } });
  const events: AgentEvent[] = [];
  await runTurn({ ...h.deps, spawnKingdom: async (members) => {
    registerTeam({ id: basename(h.root), sessionId: h.session.id,
      members: members.map((member) => ({ slug: member.slug, role: "worker", mandate: member.goal })), work, at: Date.now() });
    return "Squadra al lavoro";
  } }, "esegui il task con il team", (event) => events.push(event), new AbortController().signal);
  assert.equal(calls, 3);
  assert.equal(events.filter((event) => event.type === "done").length, 1);
});

test("team guard wakes for unread worker questions without consuming them", async t => {
  let finish!: (report: string) => void;
  const work = new Promise<string>(resolve => { finish = resolve; });
  let calls = 0;
  const controller = new AbortController();
  let watchdog: ReturnType<typeof setTimeout> | undefined;
  let post: ReturnType<typeof setTimeout> | undefined;
  t.after(() => { clearTimeout(watchdog); clearTimeout(post); controller.abort(); finish("cleanup"); });
  const h = fixture(t, { id: "fake", models: ["m"], async complete(request) {
    calls++;
    assert.ok(calls <= 4);
    if (calls === 1) return use(call("team_engage", { members: [{ slug: "worker", mandate: "Verifica" }] }));
    if (calls === 2) return end("Attendo il team");
    if (calls === 3) {
      assert.equal(teamForSession(h.session.id)?.done, false);
      return use(call("team_inbox", {}));
    }
    assert.match(JSON.stringify(request.messages), /quale controllo serve/);
    finish("Verifica riuscita");
    return end("Verificato");
  } });
  const events: AgentEvent[] = [];
  await runTurn({ ...h.deps, spawnKingdom: async () => {
    registerTeam({ id: basename(h.root), sessionId: h.session.id, members: [{ slug: "worker", role: "worker", mandate: "Verifica" }], work, at: Date.now() });
    return "Squadra al lavoro";
  } }, "esegui il task con il team", event => {
    events.push(event);
    if (event.type === "status" && event.label.startsWith("team al lavoro:") && !post) {
      watchdog = setTimeout(() => controller.abort(), 2000);
      post = setTimeout(() => resolveKingdomBus(process.env, h.config.sessionDir)
        .post(basename(h.root), "worker", "orchestratore", "quale controllo serve?", Date.now()), 25);
    }
  }, controller.signal);
  assert.equal(controller.signal.aborted, false, "worker questions must wake the waiting orchestrator");
  assert.equal(calls, 4);
  assert.ok(events.some(event => event.type === "done"));
});

test("the main agent gets a chance to recover a failed team before closing the task", async (t) => {
  let calls = 0;
  let launches = 0;
  const h = fixture(t, { id: "fake", models: ["m"], async complete(request) {
    if (request.system.startsWith("You are reviewing whether")) return end(JSON.stringify({ decision: "continue",
      reason: "Verifica richiesta e autorizzata", nextAction: "Riprova la verifica dopo l'errore temporaneo" }));
    const index = calls++;
    if (index === 0 || index === 2) {
      if (index === 2) assert.match(request.turnContext ?? "", /TALOS_TEAM_RECOVERY/);
      return use(call("team_engage", { members: [{ slug: "worker", mandate: "Verifica il task" }] }));
    }
    return end(index === 1 ? "Team finito" : "Verifica riuscita dopo recupero");
  } });
  const events: AgentEvent[] = [];
  await runTurn({ ...h.deps, spawnKingdom: async () => {
    const failed = launches++ === 0;
    const id = `${h.session.id}-${launches}`;
    t.after(() => forgetTeam(h.session.id, id));
    registerTeam({ id, sessionId: h.session.id, at: Date.now(), work: Promise.resolve(failed ? "Errore temporaneo" : "Verifica riuscita"),
      members: [{ slug: "worker", role: "worker", mandate: "Verifica", status: failed ? "failed" : "completed", ...(failed ? { error: "Errore temporaneo" } : {}) }],
    });
    return "Squadra avviata";
  } }, "verifica con il team", (event) => events.push(event), new AbortController().signal);
  assert.equal(launches, 2);
  assert.equal(events.filter((event) => event.type === "done").length, 1);
  assert.equal(events.some((event) => event.type === "error"), false);
});

for (const status of ["running", "done", "failed", "killed"] as const) {
  test(`background ${status}: only a successful exit counts as completion evidence`, async (t) => {
    const bg = backgroundManager.createTask("verifica automatica");
    if (status !== "running") backgroundManager.finishTask(bg.id, status, status === "done" ? 0 : 1);
    t.after(() => backgroundManager.finishTask(bg.id, "killed"));
    const turns = [use(call("gobidgroup_mark", { task: "T01", status: "running" })),
      use(call("bash_output", { id: bg.id, wait: false })), use(call("gobidgroup_mark", { task: "T01" })), end()];
    let index = 0;
    const h = fixture(t, { id: "fake", models: ["m"], async complete() { return turns[index++] ?? end(); } });
    h.store().setCastle("master", "Verifica", ["Controlla il comando"]);
    await runTurn(h.deps, "continua", () => {}, new AbortController().signal);
    assert.equal(h.store().castle("master")?.tasks[0]?.status, status === "done" ? "completed" : "running");
  });
}


for (const mode of ["main", "host", "nested"] as const) {
  test(`${mode} runTurn inherits the harness environment for the working context budget`, async (t) => {
    let calls = 0;
    const h = fixture(t, { id: "fake", models: ["m"], async complete() { calls++; return end(); } }, {
      TALOS_WORKING_CONTEXT_TOKENS: "42000", TALOS_CTX_LEARN: "off", TALOS_ROOM_COMPACT: "never",
    });
    const events: AgentEvent[] = [];
    const signal = new AbortController().signal;
    if (mode === "main") {
      await runTurn(h.deps, "Verifica contesto", event => events.push(event), signal);
    } else if (mode === "host") {
      const report = await runKingdomWarm({ harness: h.harness, kingdomId: h.session.id, signal, confirm: async () => true,
        castles: [{ slug: "worker", goal: "Verifica contesto" }], worktree: false,
        onEvent: (_slug, event) => events.push(event) });
      assert.equal(report[0]?.ok, true, JSON.stringify(report));
    } else {
      const report = await launchGranularKingdom({ harness: h.harness, kingdomId: h.session.id, castleSlug: "parent", signal,
        confirm: async () => true, units: [{ id: "worker", goal: "Verifica contesto" }],
        onEvent: (_slug, event) => events.push(event) });
      assert.equal(report.ok, true, JSON.stringify(report));
    }
    assert.equal(calls, 1);
    const ledgers = events.filter(event => event.type === "context_window");
    assert.equal(ledgers.length, 1);
    assert.equal(ledgers[0]!.ledger.compactAt, 42000, "runtime policy must use harness.env, not process.env");
  });
}

for (const mode of ["host", "nested"] as const) {
  for (const stopParent of [false, true]) {
    test(`${mode}: ${stopParent ? "parent abort reaches workers" : "stopping one worker preserves sibling and main"} and cleans up`, { timeout: 10_000 }, async (t) => {
      const parent = new AbortController();
      t.after(() => parent.abort());
      const signals = new Map<string, AbortSignal>();
      const events: AgentEvent[] = [];
      let ready!: () => void;
      const bothStarted = new Promise<void>(resolve => { ready = resolve; });
      let continueSibling!: () => void;
      const siblingMayFinish = new Promise<void>(resolve => { continueSibling = resolve; });
      const h = fixture(t, { id: "fake", models: ["m"], async complete(request) {
        const text = JSON.stringify(request.messages);
        const id = (mode === "host" ? /\[COLLABORATORE ([^\]]+)\]/ : /UNITA' ([^\]]+)/).exec(text)?.[1];
        assert.ok(id === "worker" || id === "sibling", text.slice(0, 300));
        const signal = request.signal!;
        signals.set(id, signal);
        if (signals.size === 2) ready();
        await new Promise<void>((resolve, reject) => {
          const onAbort = () => reject(signal.reason ?? new Error("aborted"));
          if (signal.aborted) onAbort();
          else signal.addEventListener("abort", onAbort, { once: true });
          if (id === "sibling" && !stopParent) void siblingMayFinish.then(() => {
            signal.removeEventListener("abort", onAbort); resolve();
          });
        });
        return end("Fratello completato");
      } });
      const kingdomId = h.session.id;
      const ids = ["worker", "sibling"];
      const slug = (id: string) => mode === "host" ? id : `parent/${id}`;
      const initialListeners = getEventListeners(parent.signal, "abort").length;
      const running = mode === "host"
        ? runKingdomWarm({ harness: h.harness, kingdomId, signal: parent.signal, confirm: async () => true,
          castles: ids.map(id => ({ slug: id, goal: id, area: [`src/${id}`] })), concurrency: 2, worktree: false,
          onEvent: (_slug, event) => events.push(event) })
        : launchGranularKingdom({ harness: h.harness, kingdomId, castleSlug: "parent", signal: parent.signal, confirm: async () => true,
          units: ids.map(id => ({ id, goal: id, assignment: { slug: id, goal: id, area: [`src/${id}`] } })), concurrency: 2,
          onEvent: (_slug, event) => events.push(event) });
      await bothStarted;
      assert.notEqual(signals.get("worker"), parent.signal);
      assert.notEqual(signals.get("worker"), signals.get("sibling"));
      if (stopParent) parent.abort();
      else {
        assert.deepEqual(kingdomLive.stop(kingdomId, slug("worker")), { ok: true });
        assert.equal(parent.signal.aborted, false, "main signal must remain alive");
        assert.equal(signals.get("sibling")!.aborted, false, "sibling must not be interrupted");
        continueSibling();
      }
      const report = await running;
      assert.equal(signals.get("worker")!.aborted, true);
      if ("results" in report) {
        assert.equal(report.failed, stopParent ? 2 : 1);
        assert.equal(report.done, stopParent ? 0 : 1);
      } else {
        assert.equal(report.find(result => result.slug === "worker")?.ok, false);
        assert.equal(report.find(result => result.slug === "sibling")?.ok, !stopParent);
      }
      assert.deepEqual(kingdomLive.slugs(kingdomId), []);
      assert.equal(kingdomLive.stop(kingdomId, slug("worker")).ok, false);
      assert.equal(getEventListeners(parent.signal, "abort").length, initialListeners, "parent listener must be removed");
      assert.equal(events.filter(event => event.type === "kingdom" && event.phase === "session" && event.state === "despawned").length, 2);
    });
  }
}


for (const mode of ["host", "nested"] as const) {
  test(`${mode}: retained session accepts follow-ups after done and stop with the same env and session`, { timeout: 10_000 }, async t => {
    const parent = new AbortController();
    t.after(() => parent.abort());
    const events: AgentEvent[] = [];
    const rawEvents: AgentEvent[] = [];
    const sessionIds: string[] = [];
    let calls = 0;
    let kingdomId = "";
    const slug = mode === "host" ? "worker" : "parent/worker";
    const h = fixture(t, { id: "fake", models: ["m"], async complete(request) {
      calls++;
      sessionIds.push(request.sessionId!);
      if (calls === 1) return end("Prima risposta completa");
      const text = JSON.stringify(request.messages);
      assert.match(text, /Prima risposta completa/);
      if (calls === 2) {
        assert.match(text, /follow-up in attesa/);
        await new Promise<void>((_resolve, reject) => {
          if (request.signal.aborted) reject(request.signal.reason);
          else request.signal.addEventListener("abort", () => reject(request.signal.reason), { once: true });
        });
      }
      assert.match(text, /riprendi dopo stop/);
      return end("Follow-up verificato");
    } }, { TALOS_WORKING_CONTEXT_TOKENS: "42000", TALOS_CTX_LEARN: "off", TALOS_ROOM_COMPACT: "never" });
    const observe = (event: AgentEvent) => {
      events.push(event);
      if (event.type === "kingdom" && event.phase === "start") kingdomId = event.kingdomId;
    };
    if (mode === "host") {
      const report = await runKingdomForHost({ harness: h.harness, signal: parent.signal, sink: observe,
        confirm: async () => true, retainSessions: true, onWorkerEvent: (_slug, event) => rawEvents.push(event),
        castles: [{ slug: "worker", goal: "Rispondi" }],
        env: { TALOS_KINGDOM_WORKTREE: "0" } });
      assert.match(report, /Prima risposta completa/);
    } else {
      kingdomId = h.session.id;
      const report = await launchGranularKingdom({ harness: h.harness, kingdomId, castleSlug: "parent",
        signal: parent.signal, confirm: async () => true, retainSessions: true,
        units: [{ id: "worker", goal: "Rispondi" }], onEvent: (_id, event) => observe(event) });
      assert.equal(report.ok, true);
      assert.equal(report.done, 1, "retention must not keep the original task running forever");
    }
    const waitFor = async (predicate: () => boolean) => {
      for (let i = 0; i < 400 && !predicate(); i++) await delay(5);
      assert.equal(predicate(), true, "runtime did not reach expected state");
    };
    assert.equal(kingdomLive.has(kingdomId, slug), false);
    assert.equal(kingdomLive.reachable(kingdomId, slug), true);
    const external = createUserInbox();
    assert.equal(kingdomLive.bindInbox(kingdomId, slug, external).ok, true);
    external.push("follow-up in attesa", "follow-up-2");
    assert.equal(kingdomLive.wake(kingdomId, slug).ok, true);
    await waitFor(() => calls === 2);
    assert.equal(kingdomLive.stop(kingdomId, slug).ok, true);
    await waitFor(() => !kingdomLive.has(kingdomId, slug));
    assert.equal(parent.signal.aborted, false);
    assert.equal(kingdomLive.reachable(kingdomId, slug), true);
    assert.equal(kingdomLive.deliver(kingdomId, slug, "riprendi dopo stop", "follow-up-3").ok, true);
    await waitFor(() => calls === 3 && !kingdomLive.has(kingdomId, slug));
    assert.equal(new Set(sessionIds).size, 1, "follow-ups reuse the worker's persisted Session");
    const userMessages = events.filter(event => event.type === "user_message");
    if (mode === "nested") assert.deepEqual(userMessages.map(event => event.id), ["follow-up-2", "follow-up-3"]);
    else assert.deepEqual(events.filter(event => event.type === "kingdom" && event.phase === "inbox").map(event => event.messageId), ["follow-up-2", "follow-up-3"]);
    const ledgers = (mode === "host" ? rawEvents : events).filter(event => event.type === "context_window");
    assert.equal(ledgers.length, 3);
    assert.ok(ledgers.every(event => event.ledger.compactAt === 42000));
    assert.ok(events.some(event => event.type === "kingdom" && event.phase === "session" && event.state === "idle"));
    kingdomLive.clear(kingdomId);
    assert.equal(kingdomLive.reachable(kingdomId, slug), false);
    assert.equal(kingdomLive.deliver(kingdomId, slug, "chiuso").ok, false);
    assert.equal(getEventListeners(parent.signal, "abort").length, 0);
  });
}


test("nested retained session compacts while idle, then reads urgent follow-up once without cancelling its parent", { timeout: 10_000 }, async t => {
  const parent = new AbortController();
  t.after(() => parent.abort());
  let normalCalls = 0;
  let summaries = 0;
  let interrupted: AbortSignal | undefined;
  const events: AgentEvent[] = [];
  const sessions = new Set<string>();
  const h = fixture(t, { id: "fake", models: ["m"], async complete(request) {
    if (/compressore di contesto Danilov/.test(request.system)) {
      summaries++;
      assert.match(JSON.stringify(request), /mantieni contratto/);
      return end("Contratto mantenuto: risposta iniziale verificata.");
    }
    sessions.add(request.sessionId!);
    normalCalls++;
    if (normalCalls === 1) return end(`risposta iniziale ${"verificata ".repeat(100)}`);
    if (normalCalls === 2) return end("Seconda risposta conservata");
    if (normalCalls === 3) {
      interrupted = request.signal;
      queueMicrotask(() => {
        assert.equal(kingdomLive.deliver(h.session.id, "parent/worker", "urgente unico", "urgent-once", undefined, true).ok, true);
      });
      return await new Promise<ModelTurn>((_resolve, reject) => {
        request.signal.addEventListener("abort", () => reject(new Error("steered")), { once: true });
      });
    }
    assert.equal(request.messages.filter(message => message.role === "user" && message.content.some(part => part.type === "text" && part.text === "urgente unico")).length, 1);
    return end("Urgente letto");
  } }, { TALOS_CTX_LEARN: "off", TALOS_ROOM_COMPACT: "never" });
  const harness = { ...h.harness, config: { ...h.config, compaction: { ...h.config.compaction, keepRecentTokens: 1 } } };
  await launchGranularKingdom({ harness, kingdomId: h.session.id, castleSlug: "parent", retainSessions: true,
    signal: parent.signal, confirm: async () => true, units: [{ id: "worker", goal: "rispondi" }],
    onEvent: (_id, event) => events.push(event) });
  const waitFor = async (predicate: () => boolean) => {
    for (let i = 0; i < 400 && !predicate(); i++) await delay(5);
    assert.equal(predicate(), true);
  };
  kingdomLive.deliver(h.session.id, "parent/worker", "seconda richiesta", "second-request");
  await waitFor(() => normalCalls === 2 && !kingdomLive.has(h.session.id, "parent/worker"));
  assert.equal(kingdomLive.compact(h.session.id, "parent/worker", "mantieni contratto").ok, true);
  await waitFor(() => summaries >= 1 && !kingdomLive.has(h.session.id, "parent/worker"));
  assert.equal(normalCalls, 2, "idle /compact must not invent a new user request");
  assert.equal(events.filter(event => event.type === "compacted").length, 1);
  const ledger = events.filter(event => event.type === "context_window").at(-1)!.ledger;
  const compacted = events.find(event => event.type === "compacted")!;
  assert.ok(ledger.tokens >= compacted.tokensAfter, "idle ledger includes runtime system and tools, not only history");
  assert.equal(ledger.compaction?.summaryTokens! > 0, true);
  kingdomLive.deliver(h.session.id, "parent/worker", "terza richiesta", "third-request");
  await waitFor(() => normalCalls === 4 && !kingdomLive.has(h.session.id, "parent/worker"));
  assert.equal(interrupted?.aborted, true);
  assert.equal(parent.signal.aborted, false);
  assert.equal(sessions.size, 1);
  assert.equal(events.filter(event => event.type === "user_message" && event.id === "urgent-once" && event.immediate).length, 1);
  assert.equal(events.some(event => event.type === "error"), false);
  kingdomLive.clear(h.session.id);
  assert.equal(getEventListeners(parent.signal, "abort").length, 0);
});


test("host raw events retain full tool output, count usage once and acknowledge an idle follow-up once", async t => {
  const parent = new AbortController();
  const review = new ReviewStore();
  let calls = 0;
  const full = "output ".repeat(2500) + "END-RAW-RESULT";
  const h = fixture(t, { id: "fake", models: ["m"], async complete() {
    const turn = calls++ === 0 ? use(call("parity_output", {}, "full-output")) : end("Risposta completa");
    return { ...turn, usage: { inputTokens: 10, outputTokens: 5 } };
  } });
  h.tools.register({ name: "parity_output", description: "Fixture output", schema: { type: "object", properties: {} }, handler: async () => full });
  t.after(() => { parent.abort(); review.sessions.conversations.reset(); });
  let acknowledgements = 0;
  review.sessions.onMessage((_session, messageId) => { if (messageId === "after-idle") acknowledgements++; });
  const usages: AgentEvent[] = [];
  let rawOutput = "";
  await runKingdomForHost({ harness: h.harness, signal: parent.signal, confirm: async () => true,
    castles: [{ slug: "worker", goal: "Leggi output completo" }], retainSessions: true,
    sink: event => { review.record(event); if (event.type === "usage") usages.push(event); },
    onWorkerEvent: (actor, event) => {
      if (event.type === "tool_result" && event.result.callId === "full-output") rawOutput = event.result.output;
      if (event.type !== "kingdom" && event.type !== "usage") review.recordActor(actor, event);
    },
    env: { TALOS_KINGDOM_WORKTREE: "0" } });
  const tool = review.entries().find(entry => entry.tool === "parity_output")!;
  assert.equal(tool.output, rawOutput, "same complete event as main, including the core's output_page reference");
  assert.match(tool.output!, /END-RAW-RESULT/);
  assert.match(tool.output!, /output_page/);
  assert.equal(review.entries().filter(entry => entry.tool === "parity_output").length, 1);
  const session = review.sessions.list().find(entry => entry.actor === "worker")!;
  assert.equal(session.inputTokens, 20); assert.equal(session.outputTokens, 10);
  assert.equal(usages.length, 2); assert.equal(session.running, false);
  const kingdomId = session.kingdomId!;
  assert.equal(kingdomLive.deliver(kingdomId, "worker", "follow-up", "after-idle").ok, true);
  for (let i = 0; i < 200 && (calls !== 3 || kingdomLive.has(kingdomId, "worker")); i++) await delay(10);
  assert.equal(calls, 3); assert.equal(kingdomLive.has(kingdomId, "worker"), false);
  assert.equal(acknowledgements, 1);
  assert.equal(review.sessions.get(session.id)!.inputTokens, 30);
  assert.equal(usages.length, 3);
  const source = kingdomLive.contextSource(kingdomId, "worker")!;
  assert.equal(source.session.id, session.id);
  const footer = plainText(workerFooter(review.sessions.get(session.id)!, 100, makeTheme(h.config.ui)).join("\n"));
  assert.match(footer, /45/);
  parent.abort(); assert.equal(kingdomLive.contextSource(kingdomId, "worker"), undefined);
});

for (const mode of ["host", "nested"] as const) test(`${mode}: CLI queued-only retention removes completed sessions and keeps reports`, async t => {
  const h = fixture(t, { id: "fake", models: ["m"], complete: async () => end("Risultato conservato") });
  const parent = new AbortController();
  const review = new ReviewStore();
  const events: AgentEvent[] = [];
  t.after(() => { kingdomLive.clear(h.session.id); parent.abort(); review.sessions.conversations.reset(); });
  const sink = (event: AgentEvent) => { events.push(event); review.record(event); };
  if (mode === "host") {
    const report = await runKingdomForHost({ harness: h.harness, signal: parent.signal, confirm: async () => true,
      castles: [{ slug: "worker", goal: "Verifica senza modifiche" }], retainSessions: "queued", env: h.harness.env,
      sink, onWorkerEvent: (actor, event) => review.recordActor(actor, event) });
    assert.match(report, /worker/);
  } else {
    const report = await launchGranularKingdom({ harness: h.harness, kingdomId: h.session.id, castleSlug: "parent",
      units: [{ id: "child", goal: "Verifica senza modifiche" }], retainSessions: "queued",
      signal: parent.signal, confirm: async () => true, onEvent: (_actor, event) => sink(event) });
    assert.match(JSON.stringify(report), /child/);
  }
  const sessions = events.filter(e => e.type === "kingdom" && e.phase === "session");
  const spawned = sessions.filter(e => e.type === "kingdom" && e.phase === "session" && e.state === "spawned");
  assert.ok(spawned.length > 0, "test traverses the real worker lifecycle");
  for (const event of spawned) {
    if (event.type !== "kingdom" || event.phase !== "session") continue;
    assert.equal(kingdomLive.reachable(event.kingdomId, event.slug), false);
    assert.equal(kingdomLive.contextSource(event.kingdomId, event.slug), undefined);
    assert.ok(sessions.some(e => e.type === "kingdom" && e.phase === "session" && e.sessionId === event.sessionId && e.state === "despawned"));
  }
  assert.equal(review.sessions.hasAgents, false);
  assert.deepEqual(review.sessions.list().map(s => s.id), ["main"]);
  assert.equal(parent.signal.aborted, false);
  assert.equal(getEventListeners(parent.signal, "abort").length, 0);
});

test("a finished collaborator resumes with its own history and the new message", async (t) => {
  const requests: string[] = [];
  const h = fixture(t, { id: "fake", models: ["m"], async complete(request) {
    const text = JSON.stringify(request.messages);
    requests.push(text);
    if (text.includes("Nuovo messaggio da orchestratore")) return end("secondo fatto");
    return end(text.includes("COLLABORATORE a") ? "primo fatto" : "b fatto");
  } });
  const env = { TALOS_KINGDOM_WORKTREE: "0" };
  await runKingdomForHost({ harness: h.harness, castles: [
    { slug: "a", goal: "Primo compito", area: ["a"] }, { slug: "b", goal: "Compito di b", area: ["b"] },
  ], signal: new AbortController().signal, confirm: async () => true, sink: () => {}, detach: true, env });
  const team = teamForSession(h.session.id)!;
  await team.work;
  await runKingdomForHost({ harness: h.harness, kingdomId: team.id, resume: true,
    resumeSessions: { a: `${team.id}-a` }, castles: [{ slug: "a", goal: "Secondo compito", area: ["a"] }],
    signal: new AbortController().signal, confirm: async () => true, sink: () => {}, detach: true, env });
  const resumed = teamForSession(h.session.id)!;
  assert.equal(resumed.id, team.id);
  assert.deepEqual(resumed.members.map((member) => member.slug).sort(), ["a", "b"]);
  await resumed.work;
  const last = requests.at(-1)!;
  assert.match(last, /Primo compito/);
  assert.match(last, /primo fatto/);
  assert.match(last, /Secondo compito/);
  const after = teamForSession(h.session.id)!;
  assert.equal(after.members.find((member) => member.slug === "a")?.status, "completed");
  assert.equal(after.members.find((member) => member.slug === "b")?.status, "completed");
});

test("a background agent leaves its outcome in the parent's mailbox when it finishes", async (t) => {
  const h = fixture(t, { id: "fake", models: ["m"], async complete() { return end("trovati 3 file"); } });
  const channel = new WorkspaceSession({ cwd: h.root, sessionId: h.session.id, env: { TALOS_SESSION_BUS_DIR: join(h.root, "bus") } });
  t.after(() => channel.close());
  const harness = { ...h.harness, workspaceSession: channel } as Harness;
  await runKingdomForHost({ harness, kingdomId: "kw-notify", resume: true, notify: true,
    castles: [{ slug: "explore-1", goal: "Cerca i file", role: "Explore" }],
    signal: new AbortController().signal, confirm: async () => true, sink: () => {}, detach: true, env: { TALOS_KINGDOM_WORKTREE: "0" } });
  await teamForSession(h.session.id)!.work;
  const [message] = channel.pending();
  assert.equal(message?.kind, "agent");
  assert.equal(message?.fromLabel, "explore-1");
  assert.match(message!.text, /<status>completed<\/status>[\s\S]*trovati 3 file/);
});
