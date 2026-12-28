import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultSessionDir } from "../src/core/env-paths.js";
import { rememberProjectFolder } from "../src/core/project-folders.js";
import { ScheduledPrompts } from "../src/core/scheduled-prompts.js";
import { runEnterpriseOperation } from "../src/enterprise/catalog.js";
import { projects } from "../src/enterprise/projects.js";
import { WorkQueue } from "../src/gobidgroup/work-queue.js";

function fixture(t: { after(work: () => void): void }) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "talos-work-"))), folder = join(root, "negozio"), env = { HOME: root, TALOS_CONFIG_DIR: join(root, "config"), TALOS_MANAGED_PERMISSIONS: join(root, "managed.json") };
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(folder, { recursive: true });
  const sessions = defaultSessionDir(folder, env);
  mkdirSync(sessions, { recursive: true });
  rememberProjectFolder({ cwd: folder, sessionDir: sessions }, env);
  const project = projects(env)[0]!.id;
  const call = async <T>(operation: string, fields = {}): Promise<T> => await runEnterpriseOperation(env, { operation, ...fields }) as T;
  return { root, folder, env, sessions, project, call };
}

test("schedules are listed with their chat and can be cancelled", async t => {
  const { env, call } = fixture(t), task = new ScheduledPrompts(env).create("chat-uno", { prompt: "controlla gli ordini", every_seconds: 3600 });
  const list = async () => (await call<{ schedules: readonly { id: string; chat: string; text: string }[] }>("schedules.list")).schedules;
  assert.deepEqual((await list()).map(({ id, chat, text }) => [id, chat, text]), [[task.id, "chat-uno", "controlla gli ordini"]]);
  await assert.rejects(call("schedules.cancel", { id: task.id, chat: "altra" }), /sconosciuta/);
  await call("schedules.cancel", { id: task.id, chat: "chat-uno" });
  assert.deepEqual(await list(), []);
});

test("the queue joins work items and waiting messages", async t => {
  const { sessions, project, call } = fixture(t);
  WorkQueue.open(sessions).add({ title: "Primo", brief: "fai" });
  mkdirSync(join(sessions, "queues"), { recursive: true });
  writeFileSync(join(sessions, "queues", "chat-uno.json"), JSON.stringify({ version: 1, sessionId: "chat-uno", paused: true, entries: [{ id: "m1", text: "poi i test", queuedAt: 5 }] }));
  const { work, messages } = await call<{ work: readonly { title: string; scope: string }[]; messages: readonly unknown[] }>("queue.list", { project });
  assert.deepEqual(work.map(({ title, scope }) => [title, scope]), [["Primo", "default"]]);
  assert.deepEqual(messages, [{ chat: "chat-uno", id: "m1", text: "poi i test", queuedAt: 5, paused: true }]);
});

test("evaluations and learnings are empty until Talos saves some", async t => {
  const { env, sessions, project, call } = fixture(t);
  assert.deepEqual(await call("evals.list"), { evals: [] });
  assert.deepEqual(await call("learnings.list", { project }), { facts: [] });
  assert.deepEqual(await call("knowledge.list", { project }), { maps: [] });
  mkdirSync(join(env.TALOS_CONFIG_DIR, "eval-results"), { recursive: true });
  writeFileSync(join(env.TALOS_CONFIG_DIR, "eval-results", "a.json"), JSON.stringify({ plugin: "/p", status: "completed", passed: true, createdAt: 9, cases: [] }));
  writeFileSync(join(sessions, "user-profile.json"), JSON.stringify({ version: 1, facts: [{ id: "u1", text: "preferisce risposte brevi", kind: "stile", createdAt: 1, updatedAt: 1, hits: 1 }] }));
  assert.equal((await call<{ evals: readonly { passed: boolean }[] }>("evals.list")).evals[0]!.passed, true);
  await assert.rejects(call("learnings.remove", { project, id: "risposte" }), /sconosciuta/);
  await call("learnings.remove", { project, id: "u1" });
  assert.deepEqual(await call("learnings.list", { project }), { facts: [] });
});

test("project files stay inside the project and private ones stay hidden", async t => {
  const { root, folder, project, call } = fixture(t);
  mkdirSync(join(folder, "src"));
  writeFileSync(join(folder, "src", "a.ts"), "export {};");
  writeFileSync(join(folder, ".env"), "CHIAVE=1");
  writeFileSync(join(root, "fuori.txt"), "fuori");
  symlinkSync(join(root, "fuori.txt"), join(folder, "ponte.txt"));
  symlinkSync(join(folder, ".env"), join(folder, "innocuo.txt"));
  const { entries } = await call<{ entries: readonly { name: string }[] }>("project.files", { project });
  assert.deepEqual(entries.map(({ name }) => name), ["src"]);
  assert.equal((await call<{ content: string }>("project.file", { project, path: "src/a.ts" })).content, "export {};");
  for (const path of ["../fuori.txt", "ponte.txt", ".env", "innocuo.txt"]) await assert.rejects(call("project.file", { project, path }), /esce dalla cartella|riservato/);
});

test("health and open sessions answer without a terminal", async t => {
  const { call } = fixture(t);
  assert.deepEqual(await call("sessions.open"), { sessions: [] });
  assert.ok((await call<{ checks: readonly unknown[] }>("health.read")).checks.length > 0);
});
