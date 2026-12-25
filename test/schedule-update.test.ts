import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ScheduledPrompts, startScheduledPrompts } from "../src/core/scheduled-prompts.js";
import { runtimeEvents } from "../src/core/runtime-events.js";
import { registerAutomationTools } from "../src/tools/automation.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { editSchedule } from "../src/tui/schedule-editor.js";

function fixture(t: { after(fn: () => void): void }) {
  const root = mkdtempSync(join(tmpdir(), "talos-schedule-update-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = { ...process.env, TALOS_CONFIG_DIR: root };
  return { root, env, scheduler: new ScheduledPrompts(env) };
}

test("cambiare testo o orario conserva identificativo, creazione e cronologia", (t) => {
  const { scheduler } = fixture(t), now = Date.parse("2026-11-06T12:00:00Z");
  const task = scheduler.create("s", { prompt: "Controlla i test", every_seconds: 60, time_zone: "UTC" }, now);
  scheduler.tick("s", now + 60_000);
  const delivery = scheduler.deliveries("s")[0]!;
  scheduler.acknowledge(delivery.id, "s", true);
  const text = scheduler.update(task.id, "s", { prompt: " Controlla i log " }, now + 70_000);
  assert.deepEqual([text.id, text.createdAt, text.prompt, text.everySeconds, text.lastAt, text.updatedAt], [task.id, now, "Controlla i log", 60, now + 60_000, now + 70_000]);
  const time = scheduler.update(task.id, "s", { cron: "0 9 * * *" }, now + 80_000);
  assert.equal(time.prompt, "Controlla i log");
  assert.equal(time.everySeconds, undefined);
  assert.equal(new Date(time.nextAt).toISOString(), "2026-11-07T09:00:00.000Z");
  assert.equal(new Date(scheduler.update(task.id, "s", { time_zone: "Europe/Rome" }, now + 90_000).nextAt).toISOString(), "2026-11-07T08:00:00.000Z");
  assert.equal(scheduler.list("s").length, 1);
  assert.equal(scheduler.deliveries("s")[0]!.state, "completed");
  assert.equal(scheduler.tick("s", Date.parse("2026-11-07T08:00:01Z"))[0]!.prompt, "Controlla i log");
});

test("rifiuta modifiche vuote, non valide, di altre chat o di pianificazioni annullate", (t) => {
  const { scheduler } = fixture(t), task = scheduler.create("s", { prompt: "A", every_seconds: 60 });
  assert.throws(() => scheduler.update(task.id, "s", {}), /Indica cosa cambiare/);
  assert.throws(() => scheduler.update(task.id, "s", { prompt: "  " }), /non valido/);
  assert.throws(() => scheduler.update(task.id, "s", { cron: "99 * * * *" }), /Intervallo cron/);
  assert.throws(() => scheduler.update(task.id, "s", { every_seconds: 5, cron: "* * * * *" }), /every_seconds, cron oppure at/);
  assert.throws(() => scheduler.update(task.id, "s", { expires_at: "2020-01-01" }), /Scadenza/);
  assert.throws(() => scheduler.update(task.id, "altra", { prompt: "B" }), /non attiva/);
  assert.equal(scheduler.list("s")[0]!.prompt, "A");
  scheduler.cancel(task.id, "s");
  assert.throws(() => scheduler.update(task.id, "s", { prompt: "B" }), /non attiva/);
});

test("un'esecuzione gia' in attesa parte con il testo nuovo e mai con quello vecchio", async (t) => {
  const { env, scheduler } = fixture(t), owner = "schedule-update-queued", now = Date.now() - 2000;
  const task = scheduler.create(owner, { prompt: "vecchio", at: new Date(now + 1000).toISOString(), expires_at: new Date(now + 600_000).toISOString() }, now);
  const stop = startScheduledPrompts(env, () => owner);
  t.after(() => { stop(); runtimeEvents.settle(owner, false); runtimeEvents.discard(owner, () => true); });
  while (!runtimeEvents.has(owner)) await new Promise((resolve) => setTimeout(resolve, 20));
  const id = scheduler.deliveries(owner)[0]!.id;
  assert.throws(() => scheduler.update(task.id, owner, { prompt: "nuovo" }), /non attiva/, "un orario unico gia' scattato non si modifica");
  scheduler.recover(owner);
  const repeating = scheduler.create(owner, { prompt: "prima", every_seconds: 3600 }, Date.now() - 3_600_500);
  runtimeEvents.drain(owner);
  while (!runtimeEvents.has(owner)) await new Promise((resolve) => setTimeout(resolve, 20));
  scheduler.update(repeating.id, owner, { prompt: "dopo" });
  assert.equal(runtimeEvents.has(owner), false);
  const queued = scheduler.deliveries(owner).find((item) => item.task.id === repeating.id)!;
  runtimeEvents.publish(owner, "scheduled_prompt", { id: repeating.id, prompt: "prima" }, queued.id);
  assert.deepEqual(runtimeEvents.drain(owner), [], "un evento vecchio rimasto in un altro processo viene scartato");
  while (!runtimeEvents.has(owner)) await new Promise((resolve) => setTimeout(resolve, 20));
  const event = runtimeEvents.drain(owner)[0]!;
  assert.equal(event.id, queued.id);
  assert.notEqual(event.id, id);
  assert.equal((event.data as { prompt: string }).prompt, "dopo");
});

test("lo strumento chiede conferma mostrando testo vecchio e nuovo e senza consenso non cambia niente", async (t) => {
  const { root, env, scheduler } = fixture(t), tools = new ToolRegistry(), asked: string[] = [];
  registerAutomationTools(tools, env);
  const task = scheduler.create("s", { prompt: "vecchio", every_seconds: 60 });
  const call = (allowed: boolean, input: Record<string, unknown>) => tools.get("schedule")!.handler({ action: "update", id: task.id, ...input }, { cwd: root, env, sessionId: "s", signal: new AbortController().signal,
    confirm: async (action, detail) => { asked.push(action + "|" + detail); return allowed; } });
  assert.equal((await call(false, { prompt: "nuovo" }) as { isError: boolean }).isError, true);
  assert.equal(scheduler.list("s")[0]!.prompt, "vecchio");
  await call(true, { prompt: "nuovo" });
  assert.equal(scheduler.list("s")[0]!.prompt, "nuovo");
  assert.match(asked[1]!, /^schedule\|update: vecchio\n→ nuovo\n60$/);
});

test("il pannello modifica testo e orario e continua a poter annullare", async (t) => {
  const { scheduler } = fixture(t), task = scheduler.create("s", { prompt: "vecchio", every_seconds: 60 }), calls: Record<string, unknown>[] = [];
  const host = (picks: unknown[], answers: (string | null)[]) => ({ choose: async () => picks.shift() as never, input: async () => answers.shift() ?? null, invoke: async (values: Record<string, unknown>) => { calls.push(values); } });
  await editSchedule(task, host(["text"], ["nuovo"]));
  await editSchedule(task, host(["text"], ["vecchio"]));
  await editSchedule(task, host(["time", "cron"], ["0 9 * * *"]));
  await editSchedule(task, host(["time", "interval"], ["120"]));
  await editSchedule(task, host(["cancel"], []));
  await editSchedule(task, host([undefined], []));
  assert.deepEqual(calls, [{ action: "update", id: task.id, prompt: "nuovo" }, { action: "update", id: task.id, cron: "0 9 * * *" }, { action: "update", id: task.id, every_seconds: 120 }, { action: "cancel", id: task.id }]);
});
