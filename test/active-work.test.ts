import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Harness } from "../src/core/bootstrap.js";
import { CommandWorkflowStore, commandWorkflowJobs, newRun, validateWorkflow } from "../src/core/command-workflows.js";
import { GoalStore } from "../src/core/goals.js";
import { monitors } from "../src/core/monitors.js";
import { ScheduledPrompts } from "../src/core/scheduled-prompts.js";
import { createUserInbox } from "../src/core/user-inbox.js";
import { kingdomLive } from "../src/gobidgroup/kingdom-live.js";
import { activeWork, activeWorkLines } from "../src/tui/active-work.js";
import { BUILTIN_COMMANDS } from "../src/tui/commands.js";
import { getLanguage, setLanguage } from "../src/tui/i18n.js";
import { liveCommandAllowed } from "../src/tui/live-command.js";

test("una sola schermata riunisce obiettivo, collaboratori, workflow, monitor, lavori remoti e richieste programmate", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "talos-active-")), cwd = join(root, "progetto"), sessionDir = join(root, "sessioni"), language = getLanguage();
  mkdirSync(cwd); setLanguage("it");
  const env = { ...process.env, HOME: root, TALOS_CONFIG_DIR: join(root, "config") } as NodeJS.ProcessEnv;
  const harness = { config: { cwd, sessionDir }, env, session: { id: "mia" }, workSessionIds: () => ["mia"],
    mcp: { tasks: () => [{ id: "t1", server: "remoto", status: "working", message: "indicizza" }, { id: "t2", server: "remoto", status: "completed" }] }, plugins: {} } as unknown as Harness;
  t.after(() => { setLanguage(language); kingdomLive.clearAll(); monitors.stopSession("mia"); rmSync(root, { recursive: true, force: true }); });
  assert.deepEqual(activeWork({ ...harness, mcp: undefined } as unknown as Harness), []);
  assert.equal(activeWorkLines([]).length, 1);

  new GoalStore(sessionDir, "mia").set("Tutti i test passano");
  const schedules = new ScheduledPrompts(env);
  schedules.create("mia", { prompt: "Controlla\ni log", every_seconds: 600 });
  schedules.create("altra", { prompt: "Di un'altra chat", every_seconds: 600 });
  schedules.cancel(schedules.create("mia", { prompt: "Annullata", every_seconds: 600 }).id, "mia");
  kingdomLive.register("k", "revisore-codice", createUserInbox());
  await monitors.start({ path: cwd }, { cwd, env, sessionId: "mia", signal: new AbortController().signal, confirm: async () => true });
  const store = new CommandWorkflowStore(cwd, env), workflow = store.save(validateWorkflow({ name: "rilascio", description: "x", steps: [{ name: "prepara", run: "true" }] }));
  const run = newRun(workflow, "mia", "user");
  const done = commandWorkflowJobs.start(workflow, run, { store, runStep: (_step, signal) => new Promise((resolve) => signal.addEventListener("abort", () => resolve({ ok: false, output: "" }), { once: true })) });

  const lines = activeWorkLines(activeWork(harness)), text = lines.join("\n");
  assert.match(text, /Obiettivo \(1\) · \/goal\n {2}Tutti i test passano · in corso · giro 0/);
  assert.match(text, /Collaboratori \(1\) · \/agents\n {2}Revisore codice/);
  assert.match(text, /Workflow \(1\) · \/workflow\n {2}rilascio · \d+s · prepara/);
  assert.match(text, /\(1\) · \/monitor\n/);
  assert.match(text, /Lavori remoti \(1\) · \/mcp-tasks\n {2}remoto: indicizza · t1/);
  assert.match(text, /Richieste programmate \(1\) · \/loop\n {2}Controlla i log · .*600s/);
  assert.doesNotMatch(text, /altra chat|Annullata/);
  assert.match(activeWorkLines(activeWork(harness, ["altra"])).join("\n"), /Di un'altra chat/);
  commandWorkflowJobs.stop(run.id);
  await done;
  assert.doesNotMatch(activeWorkLines(activeWork(harness)).join("\n"), /rilascio/);
});

test("il comando ha nomi liberi e si apre anche mentre Talos lavora", () => {
  const names = BUILTIN_COMMANDS.flatMap((command) => [command.name, ...command.aliases ?? []]);
  for (const name of ["active", "attivi"]) {
    assert.equal(names.filter((item) => item === name).length, 1);
    assert.equal(liveCommandAllowed("/" + name), true);
  }
});
