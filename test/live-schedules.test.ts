import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bootstrap } from "../src/core/bootstrap.js";
import { CommandWorkflowStore, validateWorkflow } from "../src/core/command-workflows.js";
import { ScheduledPrompts, type ScheduledDelivery, type ScheduledPrompt } from "../src/core/scheduled-prompts.js";
import { LIVE_MCP_TOOLS, TALOS_ACTIONS } from "../src/live/live-mcp.js";
import { liveBridgeRequest } from "../src/live/live-bridge.js";
import type { LiveRequest } from "../src/live/live-protocol.js";
import { LiveScheduleQueue, scheduleRequestInput, scheduleViews, type LiveSchedules } from "../src/live/live-schedules.js";
import { LiveControlServer } from "../src/live/live-server.js";
import { liveHost, type LiveWiring } from "../src/tui/live-wiring.js";

type Answer = boolean | undefined;

async function terminal(t: { after(fn: () => void): void }, options: { readonly answer?: () => Answer | Promise<Answer>; readonly rules?: object; readonly old?: boolean } = {}) {
  const cwd = mkdtempSync(join(tmpdir(), "talos-live-schedules-")), config = join(cwd, "config");
  mkdirSync(join(cwd, ".claude"), { recursive: true });
  if (options.rules) writeFileSync(join(cwd, ".claude", "settings.json"), JSON.stringify({ permissions: options.rules }));
  const env = { ...process.env, HOME: cwd, TALOS_CONFIG_DIR: config, TALOS_NO_GLOBAL_CONFIG: "1", TALOS_DEFAULT_TRUST: "deny",
    TALOS_MODELS_DEV: "0", TALOS_WORKSPACE_SESSIONS: "0", TALOS_CTX_LEARN: "0", TALOS_AUTO_TITLE: "0" };
  const harness = await bootstrap({ cwd, env });
  harness.host.bind({ mode: "tui" });
  const asked: string[] = [], view = { mode: "normal", panelOpen: false, waitingForUser: false, running: false };
  const wiring = {
    harness: () => harness, input: () => ({ viewedSession: "main", ...view }),
    sessions: () => ({ list: () => [{ id: "main", live: true, running: view.running, activity: "" }], get: () => undefined, subscribe: () => () => {} }),
    nav: { host: () => ({ harnessFor: () => undefined, ids: () => ["main"] }) },
    model: () => "m", permissions: () => view.mode, colors: () => ({ background: [0, 0, 0], foreground: [1, 1, 1] }),
    ...(options.old ? {} : { person: async (title: string, detail: string) => { asked.push(title + "\n" + detail); return options.answer ? options.answer() : true; } }),
  } as unknown as LiveWiring;
  const server = new LiveControlServer(liveHost(wiring), { token: "t" });
  t.after(() => { server.close(); harness.dispose(); rmSync(cwd, { recursive: true, force: true }); });
  const call = <T>(method: string, params: Record<string, unknown> = {}) => server.handle({ id: 1, method, params: { tab: "main", ...params } } as LiveRequest) as Promise<T>;
  const list = () => call<LiveSchedules>("schedules");
  const settled = async () => {
    for (let i = 0; i < 400; i++) {
      const { request } = await list();
      if (request && !["waiting", "asking"].includes(request.state)) return request;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    throw new Error("richiesta mai conclusa");
  };
  const request = async (params: Record<string, unknown>) => { await call("schedule_request", params); return settled(); };
  const scheduler = new ScheduledPrompts(harness.env);
  return { harness, asked, view, call, list, settled, request, scheduler, sessionId: harness.session.id };
}

test("dal desktop si crea, si modifica e si elimina solo dopo il consenso nel terminale", async t => {
  const live = await terminal(t);
  assert.equal((await live.request({ action: "create", prompt: "controlla i test", every_seconds: 600 })).state, "done");
  const [created] = (await live.list()).schedules;
  assert.deepEqual([created!.kind, created!.text, created!.status, created!.every_seconds], ["prompt", "controlla i test", "active", 600]);
  assert.equal((await live.request({ action: "update", id: created!.id, prompt: "controlla il lint", cron: "0 9 * * 1-5" })).state, "done");
  const [updated] = (await live.list()).schedules;
  assert.deepEqual([updated!.id, updated!.text, updated!.cron, updated!.every_seconds], [created!.id, "controlla il lint", "0 9 * * 1-5", undefined]);
  assert.equal((await live.request({ action: "cancel", id: created!.id })).state, "done");
  assert.deepEqual((await live.list()).schedules, []);
  assert.equal(live.asked.length, 3);
  assert.match(live.asked[0]!, /controlla i test/);
  assert.match(live.asked[2]!, /controlla il lint/);
});

test("senza consenso non cambia nulla e l'esito dice che e' stato rifiutato", async t => {
  const live = await terminal(t, { answer: () => false });
  const kept = live.scheduler.create(live.sessionId, { prompt: "resta", every_seconds: 600 });
  for (const params of [{ action: "create", prompt: "nuova", every_seconds: 60 }, { action: "update", id: kept.id, prompt: "altra" }, { action: "cancel", id: kept.id }])
    assert.equal((await live.request(params)).state, "refused");
  assert.deepEqual(live.scheduler.list(live.sessionId), [JSON.parse(JSON.stringify(kept))]);
  assert.equal(live.asked.length, 3);
});

test("una regola che consente e il bypass dei permessi non saltano la persona, un divieto resta un divieto", async t => {
  const live = await terminal(t, { answer: () => false }), decide = (rule: "allow" | "deny") => {
    const base = live.harness.host.currentContext();
    live.harness.host.currentContext = () => ({ ...base, createToolContext: signal => ({ ...base.createToolContext!(signal), permissionDecision: () => rule }) });
  };
  live.view.mode = "bypassPermissions";
  live.harness.config = { ...live.harness.config, permMode: "bypassPermissions" };
  decide("allow");
  assert.equal((await live.request({ action: "create", prompt: "x", every_seconds: 60 })).state, "refused");
  assert.equal(live.asked.length, 1);
  decide("deny");
  const denied = await live.request({ action: "create", prompt: "x", every_seconds: 60 });
  assert.equal(denied.state, "failed");
  assert.match(denied.error!, /negata/);
  assert.equal(live.asked.length, 1);
  assert.deepEqual(live.scheduler.list(live.sessionId), []);
});

test("nelle modalita' piano e senza domande la richiesta non arriva alla persona", async t => {
  const live = await terminal(t);
  for (const mode of ["plan", "dontAsk"]) {
    live.view.mode = mode;
    assert.equal((await live.request({ action: "create", prompt: "x", every_seconds: 60 })).state, "failed");
  }
  assert.deepEqual([live.asked, live.scheduler.list(live.sessionId)], [[], []]);
});

test("un workflow di comandi mostra i comandi nel terminale e non passa se nessuno puo' confermare", async t => {
  let answer = false;
  const live = await terminal(t, { answer: () => answer });
  const store = new CommandWorkflowStore(live.harness.config.cwd, live.harness.env);
  store.save(validateWorkflow({ name: "pulizia", description: "Pulisce", inputs: [{ name: "dove", required: true }], steps: [{ name: "uno", run: "echo {{dove}}" }] }, "user"));
  store.save(validateWorkflow({ name: "modello", description: "Usa il modello", steps: [{ name: "p", prompt: "riassumi" }] }, "user"));
  assert.deepEqual((await live.list()).workflows, [{ name: "pulizia", description: "Pulisce", inputs: [{ name: "dove", required: true }] }]);
  const create = { action: "create", workflow: "pulizia", inputs: { dove: "qui" }, cron: "0 9 * * *" };
  assert.equal((await live.request(create)).state, "refused");
  assert.match(live.asked[0]!, /partiranno da soli[\s\S]*echo/);
  answer = true;
  assert.equal((await live.request(create)).state, "done");
  const [task] = (await live.list()).schedules;
  assert.deepEqual([task!.kind, task!.text, task!.cron], ["workflow", "pulizia", "0 9 * * *"]);
  answer = false;
  assert.equal((await live.request({ action: "update", id: task!.id, every_seconds: 60 })).state, "refused");
  assert.equal((await live.list()).schedules[0]!.cron, "0 9 * * *");
  live.harness.host.bind({ mode: "rpc" });
  answer = true;
  const before = live.asked.length;
  assert.equal((await live.request({ action: "update", id: task!.id, every_seconds: 60 })).state, "failed");
  assert.equal(live.asked.length, before);
});

test("una consegna fallita si ripete solo col consenso", async t => {
  let answer = false;
  const live = await terminal(t, { answer: () => answer });
  const now = Date.now(), task = live.scheduler.create(live.sessionId, { prompt: "invia", every_seconds: 3600 }, now - 3_601_000);
  live.scheduler.tick(live.sessionId, now);
  const delivery = live.scheduler.deliveries(live.sessionId)[0]!;
  live.scheduler.acknowledge(delivery.id, live.sessionId, false, undefined, "rete assente");
  const [failed] = (await live.list()).schedules;
  assert.deepEqual([failed!.id, failed!.last!.state, failed!.last!.error, failed!.retry], [task.id, "failed", "rete assente", delivery.id]);
  assert.equal((await live.request({ action: "retry", id: delivery.id })).state, "refused");
  assert.equal(live.scheduler.deliveries(live.sessionId)[0]!.state, "failed");
  answer = true;
  assert.equal((await live.request({ action: "retry", id: delivery.id })).state, "done");
  assert.notEqual(live.scheduler.deliveries(live.sessionId)[0]!.state, "failed");
});

test("la domanda aspetta che il terminale sia libero e una sola richiesta alla volta resta in attesa", async t => {
  const live = await terminal(t);
  live.view.running = true;
  await live.call("schedule_request", { action: "create", prompt: "dopo", every_seconds: 60 });
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal((await live.list()).request!.state, "waiting");
  await assert.rejects(live.call("schedule_request", { action: "create", prompt: "altra", every_seconds: 60 }), /schedule request pending/);
  assert.deepEqual(live.asked, []);
  live.view.running = false;
  assert.equal((await live.settled()).state, "done");
  assert.deepEqual(live.scheduler.list(live.sessionId).map(task => task.prompt), ["dopo"]);
});

test("se parte un turno la domanda si ritira e torna, se nessuno risponde scade senza effetti", async () => {
  let running = false, asked = 0;
  const job = { tab: "main", sessionId: "s", action: "create" as const, input: {} };
  const waitAbort = (signal: AbortSignal) => new Promise<{ state: "interrupted" }>(resolve => { signal.addEventListener("abort", () => resolve({ state: "interrupted" })); });
  const queue = new LiveScheduleQueue({ free: () => !running, interrupted: () => running, pollMs: 2, answerMs: 120, run: (_job, signal) => { asked++; if (asked === 1) running = true; else running = false; setTimeout(() => { running = false; }, 10); return waitAbort(signal); } });
  queue.submit(job);
  await new Promise(resolve => setTimeout(resolve, 250));
  assert.equal(queue.request("s")!.state, "unanswered");
  assert.ok(asked >= 2);
});

test("richieste malformate si fermano prima di disturbare la persona", async t => {
  const live = await terminal(t);
  const refused: readonly [Record<string, unknown>, RegExp][] = [
    [{ action: "sospendi" }, /invalid action/], [{ action: "create", prompt: "x" }, /required/], [{ action: "create", every_seconds: 60 }, /prompt or workflow/],
    [{ action: "create", prompt: "x", workflow: "y", every_seconds: 60 }, /prompt or workflow/], [{ action: "create", prompt: "x", cron: "a b" }, /cinque campi/],
    [{ action: "create", prompt: "x", every_seconds: 60, cron: "0 9 * * *" }, /only one/], [{ action: "create", prompt: "x", at: "2001-01-01T00:00" }, /futuro/],
    [{ action: "cancel" }, /invalid id/], [{ action: "create", workflow: "w", inputs: { a: 1 }, every_seconds: 60 }, /invalid inputs/],
  ];
  for (const [params, reason] of refused) await assert.rejects(live.call("schedule_request", params), reason);
  assert.deepEqual(live.asked, []);
  const { input } = scheduleRequestInput({ action: "create", prompt: "x", every_seconds: 60, expires_at: "2099-01-01", time_zone: "UTC", max_minutes: 60 });
  assert.deepEqual(input, { action: "create", prompt: "x", every_seconds: 60 });
});

test("lo stato distingue attive, ferme, scadute, concluse e annullate", () => {
  const now = Date.now(), base: ScheduledPrompt = { id: "a", sessionId: "s", prompt: "p", createdAt: now - 1000, expiresAt: now + 60_000, everySeconds: 60, timeZone: "UTC", nextAt: now + 30_000, active: true };
  const once = { ...base, everySeconds: undefined, active: false, lastAt: now - 10 };
  const status = (task: ScheduledPrompt) => scheduleViews([task], [], now)[0]?.status;
  assert.equal(status(base), "active");
  assert.equal(status({ ...base, active: false, stopped: "changed" }), "stopped");
  assert.equal(status({ ...base, active: false, expiresAt: now - 1 }), "expired");
  assert.equal(status({ ...base, expiresAt: now - 1 }), "expired");
  assert.equal(status(once), "done");
  assert.equal(status({ ...base, active: false }), undefined);
  assert.equal(status({ ...once, cancelled: true }), undefined);
  assert.equal(status({ ...base, active: false, expiresAt: now - 30 * 86_400_000 }), undefined);
  const failed: ScheduledDelivery = { id: "d", task: base, state: "failed" };
  assert.equal(scheduleViews([base], [failed], now)[0]!.retry, "d");
  assert.equal(scheduleViews([{ ...base, active: false, stopped: "changed" }], [failed], now)[0]!.retry, undefined);
});

test("chi non puo' chiedere a una persona, il ponte e l'MCP non hanno le automazioni", async t => {
  const live = await terminal(t, { old: true });
  await assert.rejects(live.list(), /not supported/);
  await assert.rejects(live.call("schedule_request", { action: "create", prompt: "x", every_seconds: 60 }), /not supported/);
  for (const method of ["schedules", "schedule_request"]) assert.throws(() => liveBridgeRequest(1, `live:${method} {}`, "main", true), /not allowed/);
  const reachable = [...LIVE_MCP_TOOLS.map(tool => tool.method), ...Object.values(TALOS_ACTIONS)];
  assert.equal(reachable.some(method => method.startsWith("schedule")), false);
});
