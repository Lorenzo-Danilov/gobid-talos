import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CommandWorkflowStore, commandWorkflowJobs, newRun, validateWorkflow } from "../src/core/command-workflows.js";
import { ScheduledPrompts, startScheduledPrompts } from "../src/core/scheduled-prompts.js";
import { unattendedProblem, workflowFingerprint } from "../src/core/scheduled-workflow.js";
import { runtimeEvents } from "../src/core/runtime-events.js";
import { registerAutomationTools } from "../src/tools/automation.js";
import { bashTool } from "../src/tools/builtin.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { prepareScheduledWorkflow, scheduledWorkflowStarter, type ScheduledWorkflowHost } from "../src/tools/scheduled-workflows.js";
import { createSchedule } from "../src/tui/schedule-editor.js";
import type { ToolContext } from "../src/core/types.js";
import { getLanguage, setLanguage } from "../src/tui/i18n.js";

const OWNER = "sessione-automazioni";

function fixture(t: { after(fn: () => void): void }) {
  const root = mkdtempSync(join(tmpdir(), "talos-scheduled-workflow-")), cwd = join(root, "progetto"), language = getLanguage();
  mkdirSync(cwd); setLanguage("it");
  const env = { ...process.env, HOME: root, TALOS_CONFIG_DIR: join(root, "config"), TALOS_SANDBOX: "0" } as NodeJS.ProcessEnv;
  const store = new CommandWorkflowStore(cwd, env), scheduler = new ScheduledPrompts(env), tools = new ToolRegistry(), notices: string[] = [], asked: string[] = [];
  tools.register(bashTool);
  const save = (steps: readonly Record<string, unknown>[], extra: Record<string, unknown> = {}) => store.save(validateWorkflow({ name: "pulizia", description: "Pulisce", steps, ...extra }));
  const context = (signal = new AbortController().signal, extra: Partial<ToolContext> = {}): ToolContext => ({ cwd, env, tools, sessionId: OWNER, signal, confirm: async (action) => { asked.push(action); return true; }, ...extra });
  const host = (extra: Partial<ScheduledWorkflowHost> = {}) => scheduledWorkflowStarter({ env, trusted: false, cwd: () => cwd, mode: () => "tui", permMode: () => "normal", context: (signal) => context(signal), notify: (text, level) => { notices.push(level + ":" + text); }, ...extra });
  const due = (input: Record<string, unknown> = {}) => {
    const now = Date.now(), { scheduled } = prepareScheduledWorkflow({ workflow: "pulizia", ...input }, context(), false);
    const task = scheduler.create(OWNER, { every_seconds: 60 }, now - 61_000, scheduled);
    scheduler.tick(OWNER, now);
    return { task, delivery: scheduler.deliveries(OWNER).find((item) => item.task.id === task.id)! };
  };
  const settled = async (id: string) => {
    for (let i = 0; i < 1000; i++) {
      const item = scheduler.deliveries(OWNER).find((row) => row.id === id)!;
      if (["completed", "failed"].includes(item.state)) return item;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error("automazione mai conclusa");
  };
  t.after(() => { setLanguage(language); rmSync(root, { recursive: true, force: true }); });
  return { root, cwd, env, store, scheduler, tools, save, context, host, due, settled, notices, asked };
}

test("esegue i comandi salvati senza modello, senza domande e con lo storico normale", async (t) => {
  const f = fixture(t), starter = f.host();
  f.save([{ name: "scrivi", run: "printf '%s' {{testo}} > fatto.txt" }], { inputs: [{ name: "testo" }] });
  const { delivery } = f.due({ inputs: { testo: "a; b" } });
  f.asked.length = 0;
  starter.start(delivery, f.scheduler, "io");
  starter.start(delivery, f.scheduler, "io");
  assert.equal((await f.settled(delivery.id)).state, "completed");
  assert.equal(readFileSync(join(f.cwd, "fatto.txt"), "utf8"), "a; b");
  assert.deepEqual(f.asked, []);
  assert.equal(f.store.runs("pulizia").length, 1);
  assert.equal(runtimeEvents.has(OWNER), false, "nessun evento sveglia il modello");
  assert.deepEqual(f.notices, ["info:Automazione pulizia completata"]);
});

test("se il workflow cambia dopo il consenso si ferma, avvisa e riparte solo con un consenso nuovo", async (t) => {
  const f = fixture(t), starter = f.host();
  f.save([{ name: "uno", run: "touch uno" }]);
  const { task, delivery } = f.due();
  f.save([{ name: "uno", run: "touch intruso" }]);
  starter.start(delivery, f.scheduler, "io");
  const result = await f.settled(delivery.id);
  assert.equal(result.state, "failed");
  assert.match(f.notices[0]!, /^warn:.*fermata: il workflow è cambiato/);
  assert.equal(existsSync(join(f.cwd, "intruso")), false);
  const stopped = f.scheduler.list(OWNER)[0]!;
  assert.deepEqual([stopped.active, stopped.stopped], [false, "changed"]);
  assert.deepEqual(f.scheduler.tick(OWNER, Date.now() + 120_000), []);
  registerAutomationTools(f.tools, f.env, { trusted: false, personAnswers: () => true });
  const details: string[] = [], renew = (allowed: boolean) => f.tools.get("schedule")!.handler({ action: "update", id: task.id }, f.context(undefined, { confirm: async (action, detail) => { details.push(action + "\n" + detail); return allowed; } }));
  await renew(false);
  assert.equal(f.scheduler.list(OWNER)[0]!.active, false);
  await renew(true);
  const renewed = f.scheduler.list(OWNER)[0]!;
  assert.deepEqual([renewed.id, renewed.active, renewed.stopped, renewed.workflow!.fingerprint], [task.id, true, undefined, workflowFingerprint(f.store.read("pulizia")!)]);
  assert.match(details[0]!, /^permission_rule_ask\n[\s\S]*senza chiamare il modello[\s\S]*touch intruso/);
});

test("anche un workflow cancellato o modificato a mano in modo non valido ferma l'automazione", async (t) => {
  const f = fixture(t), starter = f.host();
  f.save([{ name: "uno", run: "true" }]);
  const { delivery } = f.due();
  f.store.delete("pulizia");
  starter.start(delivery, f.scheduler, "io");
  await f.settled(delivery.id);
  assert.equal(f.scheduler.list(OWNER)[0]!.stopped, "changed");
});

test("passi con modello, strumenti o segreti non si possono pianificare", (t) => {
  const f = fixture(t);
  for (const step of [{ name: "p", prompt: "riassumi" }, { name: "t", tool: "read_file", args: { path: "x" } }, { name: "v", run: "deploy", vault_env: { TOKEN: "NOME" } }]) {
    const workflow = f.save([{ name: "ok", run: "true" }, step]);
    assert.match(unattendedProblem(workflow)!, new RegExp('"' + step.name + '"'));
    assert.throws(() => prepareScheduledWorkflow({ workflow: "pulizia" }, f.context(), false), /non puo' partire da solo/);
  }
  assert.throws(() => prepareScheduledWorkflow({ workflow: "assente" }, f.context(), false), /non trovato/);
  f.save([{ name: "ok", run: "true" }]);
  assert.throws(() => prepareScheduledWorkflow({ workflow: "pulizia", max_minutes: 0 }, f.context(), false), /max_minutes/);
  assert.throws(() => prepareScheduledWorkflow({ workflow: "pulizia" }, f.context(undefined, { permissionDecision: () => "deny" }), false), /negano/);
});

test("regole negate dopo il consenso, richieste di conferma e modalita' piano non passano", async (t) => {
  const f = fixture(t);
  f.save([{ name: "uno", run: "touch vietato" }]);
  const denied = f.due();
  f.host({ context: (signal) => f.context(signal, { permissionDecision: () => "deny" }) }).start(denied.delivery, f.scheduler, "io");
  assert.match((await f.settled(denied.delivery.id)).error!, /negano uno/);
  f.scheduler.cancel(denied.task.id, OWNER);
  const asks = f.due();
  f.host({ context: (signal) => f.context(signal, { permissionDecision: () => "ask" }) }).start(asks.delivery, f.scheduler, "io");
  assert.equal((await f.settled(asks.delivery.id)).state, "failed");
  f.scheduler.cancel(asks.task.id, OWNER);
  const waiting = f.due();
  for (const extra of [{ permMode: () => "plan" as const }, { permMode: () => "dontAsk" as const }, { mode: () => "print" as const }]) f.host(extra).start(waiting.delivery, f.scheduler, "io");
  assert.equal(f.scheduler.deliveries(OWNER).find((item) => item.id === waiting.delivery.id)!.state, "queued");
  f.host({ cwd: () => f.root }).start(waiting.delivery, f.scheduler, "io");
  assert.match((await f.settled(waiting.delivery.id)).error!, /altra cartella/);
  assert.equal(existsSync(join(f.cwd, "vietato")), false);
});

test("non si sovrappone a un'esecuzione in corso e non si pianifica due volte", async (t) => {
  const f = fixture(t), workflow = f.save([{ name: "lento", run: "sleep 30" }]);
  const { delivery, task } = f.due();
  assert.throws(() => f.scheduler.create("altra-chat", { every_seconds: 60 }, undefined, task.workflow), /gia' pianificato/);
  const manual = newRun(workflow, OWNER, "user");
  const running = commandWorkflowJobs.start(workflow, manual, { store: f.store, runStep: (_step, signal) => new Promise((resolve) => signal.addEventListener("abort", () => resolve({ ok: false, output: "" }), { once: true })) });
  f.host().start(delivery, f.scheduler, "io");
  assert.match((await f.settled(delivery.id)).error!, /ancora in corso/);
  commandWorkflowJobs.stop(manual.id);
  await running;
  assert.equal(f.store.runs("pulizia").length, 1);
});

test("il tempo massimo e la chiusura di Talos fermano i comandi", async (t) => {
  const f = fixture(t);
  f.save([{ name: "lento", run: "sleep 30; touch tardi" }]);
  const limited = f.due(), task = { ...limited.delivery.task, workflow: { ...limited.delivery.task.workflow!, maxMinutes: 0.005 } };
  const limitedScheduler = Object.assign(Object.create(f.scheduler) as ScheduledPrompts, { list: () => [task] });
  f.host().start({ ...limited.delivery, task }, limitedScheduler, "io");
  assert.match((await f.settled(limited.delivery.id)).error!, /fermata dopo/);
  assert.equal(f.store.lastRun("pulizia")!.state, "stopped");
  f.scheduler.cancel(limited.task.id, OWNER);
  const closing = f.due(), starter = f.host();
  starter.start(closing.delivery, f.scheduler, "token");
  while (!f.store.runs("pulizia").some((run) => run.state === "running")) await new Promise((resolve) => setTimeout(resolve, 10));
  starter.close();
  f.scheduler.recover(undefined, "token");
  while (f.store.runs("pulizia").some((run) => run.state === "running")) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(f.scheduler.deliveries(OWNER).find((item) => item.id === closing.delivery.id)!.state, "failed");
  assert.equal(existsSync(join(f.cwd, "tardi")), false);
});

test("il pannello propone i workflow di soli comandi e chiede i loro valori", async (t) => {
  const f = fixture(t), calls: Record<string, unknown>[] = [], offered: string[] = [];
  f.save([{ name: "uno", run: "echo {{dove}}" }], { inputs: [{ name: "dove" }] });
  f.store.save(validateWorkflow({ name: "con-modello", description: "x", steps: [{ name: "p", prompt: "ciao" }] }));
  const picks: unknown[] = ["pulizia", "interval"], answers = ["600", "qui"];
  await createSchedule(f.cwd, f.env, { choose: async (options) => { offered.push(...options.map((option) => option.label)); return picks.shift() as never; }, input: async () => answers.shift() ?? null, invoke: async (values) => { calls.push(values); } });
  assert.ok(offered.includes("Comandi: pulizia") && !offered.includes("Comandi: con-modello"));
  assert.deepEqual(calls, [{ action: "create", workflow: "pulizia", inputs: { dove: "qui" }, every_seconds: 600 }]);
});

test("in una sessione vera l'automazione parte da sola all'orario e avvisa", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "talos-scheduled-real-")), cwd = join(root, "progetto");
  mkdirSync(cwd);
  const env = { PATH: process.env["PATH"], HOME: root, TALOS_CONFIG_DIR: join(root, "config"), TALOS_SANDBOX: "0", TALOS_NO_EXTENSIONS: "1", TALOS_DEFAULT_TRUST: "trust", ANTHROPIC_API_KEY: ["chiave", "finta"].join("-") } as NodeJS.ProcessEnv;
  const { bootstrap } = await import("../src/core/bootstrap.js");
  const harness = await bootstrap({ cwd, env, skipExtensions: true } as never);
  t.after(() => { harness.dispose(); rmSync(root, { recursive: true, force: true }); });
  const notices: string[] = [], asked: string[] = [];
  harness.host.bind({ mode: "tui", ui: { notify: (text: string) => { notices.push(text); }, confirm: async () => { asked.push("conferma"); return true; }, input: async () => null, select: async () => null } as never });
  new CommandWorkflowStore(cwd, env).save(validateWorkflow({ name: "segna", description: "x", steps: [{ name: "scrivi", run: "echo ok > fatto.txt" }] }));
  const { invokeToolCall } = await import("../src/core/tool-executor.js");
  const context = harness.host.currentContext().createToolContext!(new AbortController().signal);
  const created = await invokeToolCall({ type: "tool_call", id: "c", name: "schedule", input: { action: "create", workflow: "segna", at: new Date(Date.now() + 1200).toISOString() } }, context);
  assert.equal(created.isError ?? false, false, created.output);
  assert.equal(asked.length, 1);
  const schedules = new ScheduledPrompts(env);
  for (let i = 0; i < 800 && !["completed", "failed"].includes(schedules.deliveries(harness.session.id)[0]?.state ?? ""); i++) await new Promise((resolve) => setTimeout(resolve, 10));
  const delivery = schedules.deliveries(harness.session.id)[0]!;
  assert.equal(delivery.state, "completed", delivery.error);
  assert.equal(readFileSync(join(cwd, "fatto.txt"), "utf8"), "ok\n");
  assert.equal(asked.length, 1, "all'orario non chiede niente");
  assert.equal(notices.some((text) => /segna/.test(text)), true);
  assert.equal(runtimeEvents.has(harness.session.id), false);
});

test("ripetere un'esecuzione fallita rilancia i comandi approvati, mai il modello, e non se l'automazione e' ferma", async (t) => {
  const f = fixture(t), starter = f.host(), asked: string[] = [];
  f.save([{ name: "uno", run: "test -f pronto" }]);
  const { task, delivery } = f.due();
  starter.start(delivery, f.scheduler, "io");
  assert.equal((await f.settled(delivery.id)).state, "failed");
  registerAutomationTools(f.tools, f.env, { trusted: false, personAnswers: () => true });
  const retry = () => f.tools.get("schedule")!.handler({ action: "retry", id: delivery.id }, f.context(undefined, { confirm: async (action) => { asked.push(action); return true; } }));
  await retry();
  assert.deepEqual(asked, ["permission_rule_ask"]);
  await f.tools.get("bash")!.handler({ command: "touch pronto" }, f.context());
  const stop = startScheduledPrompts(f.env, () => OWNER, starter.start);
  t.after(stop);
  await new Promise((resolve) => setTimeout(resolve, 1100));
  assert.equal((await f.settled(delivery.id)).state, "completed");
  assert.equal(runtimeEvents.has(OWNER), false);
  f.scheduler.cancel(task.id, OWNER);
  const second = f.due();
  f.scheduler.stop(second.task.id, OWNER);
  const runs = f.store.runs("pulizia").length;
  f.host().start(second.delivery, f.scheduler, "altro");
  assert.match((await f.settled(second.delivery.id)).error!, /è ferma/);
  assert.equal(f.store.runs("pulizia").length, runs);
});

test("senza una persona che risponde il consenso non si puo' dare, nemmeno con --yolo", async (t) => {
  const f = fixture(t), root = f.root;
  f.save([{ name: "uno", run: "true" }]);
  const { bootstrap } = await import("../src/core/bootstrap.js");
  const env = { PATH: process.env["PATH"], HOME: root, TALOS_CONFIG_DIR: join(root, "config"), TALOS_PERM_MODE: "bypassPermissions", TALOS_NO_EXTENSIONS: "1", ANTHROPIC_API_KEY: ["chiave", "finta"].join("-") } as NodeJS.ProcessEnv;
  const harness = await bootstrap({ cwd: f.cwd, env, skipExtensions: true } as never);
  t.after(() => harness.dispose());
  const asked: string[] = [], schedule = harness.tools.get("schedule")!;
  const call = (confirm: ToolContext["confirm"]) => schedule.handler({ action: "create", workflow: "pulizia", every_seconds: 60 }, f.context(undefined, { env, confirm })) as Promise<unknown>;
  for (const mode of ["print", "rpc", "sdk"] as const) {
    harness.host.bind({ mode });
    const refused = await call(async () => true) as { isError?: boolean; output: string };
    assert.equal(refused.isError, true, mode);
    assert.match(refused.output, /solo a mano/);
  }
  harness.host.bind({ mode: "tui", ui: { notify() {}, confirm: async (title: string) => { asked.push(title); return false; }, input: async () => null, select: async () => null } as never });
  const real = harness.host.currentContext().createToolContext!(new AbortController().signal);
  assert.equal((await call(real.confirm) as { isError?: boolean }).isError, true);
  assert.equal(asked.length, 1, "anche senza conferme attive la domanda arriva alla persona");
  assert.deepEqual(new ScheduledPrompts(env).list(OWNER), []);
});
