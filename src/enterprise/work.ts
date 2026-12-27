import { readdirSync } from "node:fs";
import { join } from "node:path";
import { readConfigObject } from "../core/config-storage.js";
import { runDoctor } from "../core/doctor.js";
import { talosConfigDir } from "../core/env-paths.js";
import { ScheduledPrompts, type ScheduledDelivery, type ScheduledPrompt } from "../core/scheduled-prompts.js";
import { isRecord } from "../core/values.js";
import { CodeWikiCatalog } from "../gobidgroup/code-wiki-store.js";
import { forgetUserFact, readUserProfile } from "../gobidgroup/user-profile.js";
import { WorkQueue } from "../gobidgroup/work-queue.js";
import { connectLive } from "../live/live-client.js";
import type { LiveState } from "../live/live-protocol.js";
import { listLiveInstances, type LiveInstance } from "../live/live-registry.js";
import { scheduleViews } from "../live/live-schedules.js";
import { EnterpriseError } from "./errors.js";
import { withoutSecrets } from "./hidden-values.js";
import { optionalText, requiredText, type Operations } from "./operation.js";
import { placeOf, projectOf } from "./projects.js";

const PROJECT = { project: "id da memory.projects" }, LIVE_MS = 2000;

function jsonNames(folder: string): readonly string[] {
  try { return readdirSync(folder).filter(name => name.endsWith(".json")).map(name => name.slice(0, -5)).sort(); }
  catch { return []; }
}

function listOf<T>(value: unknown): readonly T[] {
  return Array.isArray(value) ? value as readonly T[] : [];
}

function schedules(env: NodeJS.ProcessEnv): readonly unknown[] {
  const saved = readConfigObject(join(talosConfigDir(env), "scheduled-prompts.json")), tasks = listOf<ScheduledPrompt>(saved["tasks"]), deliveries = listOf<ScheduledDelivery>(saved["deliveries"]);
  return [...new Set(tasks.map(({ sessionId }) => sessionId))].flatMap(chat =>
    scheduleViews(tasks.filter(({ sessionId }) => sessionId === chat), deliveries.filter(({ task }) => task.sessionId === chat)).map(view => ({ chat, ...view })));
}

function waitingMessages(sessions: string): readonly unknown[] {
  const folder = join(sessions, "queues");
  return jsonNames(folder).flatMap(chat => {
    try {
      const saved = readConfigObject(join(folder, chat + ".json"));
      return listOf<unknown>(saved["entries"]).filter(isRecord).map(({ id, text, queuedAt }) => ({ chat, id, text, queuedAt, paused: saved["paused"] === true }));
    } catch { return []; }
  });
}

function evaluations(env: NodeJS.ProcessEnv): readonly { readonly id: string; readonly createdAt: number }[] {
  const folder = join(talosConfigDir(env), "eval-results");
  return jsonNames(folder).flatMap(id => {
    try {
      const { plugin, model, status, passed, threshold, expectedRuns, createdAt, cases } = readConfigObject(join(folder, id + ".json"));
      return [{ id, plugin, model, status, passed, threshold, expectedRuns, createdAt: Number(createdAt) || 0, cases: listOf(cases) }];
    } catch { return []; }
  }).sort((first, second) => second.createdAt - first.createdAt);
}

async function openSession(instance: LiveInstance): Promise<unknown> {
  const { id, cwd, startedAt, version } = instance;
  let timer: NodeJS.Timeout | undefined;
  const ask = async (): Promise<unknown> => {
    const connection = await connectLive(instance, LIVE_MS);
    try {
      const { title, model, permissions, waitingForUser, tabs } = await connection.request("state") as LiveState;
      return { id, cwd, startedAt, version, title, model, permissions, waitingForUser, tabs: tabs.map(({ title: name, kind, running, activity }) => ({ title: name, kind, running, activity })) };
    } finally { connection.close(); }
  };
  const late = new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new Error("nessuna risposta")), LIVE_MS); });
  try { return await Promise.race([ask(), late]); }
  catch { return { id, cwd, startedAt, version, unreachable: true }; }
  finally { clearTimeout(timer); }
}

export const workOperations: Operations = {
  "schedules.list": { write: false, about: "Richieste e workflow pianificati, con la chat a cui appartengono", fields: {}, run: (_input, env) => withoutSecrets({ schedules: schedules(env) }) },
  "schedules.cancel": { write: true, about: "Annulla una pianificazione", fields: { id: "id da schedules.list", chat: "chat da schedules.list" }, run: (input, env) => {
    const id = requiredText(input, "id"), chat = requiredText(input, "chat"), scheduler = new ScheduledPrompts(env);
    if (!scheduler.list(chat).some(task => task.id === id)) throw new EnterpriseError(`pianificazione sconosciuta: ${id}`, "not_found");
    scheduler.cancel(id, chat);
    return { id, chat };
  } },
  "queue.list": { write: false, about: "Lavori in coda e messaggi in attesa di un progetto", fields: PROJECT, run: (input, env) => {
    const { sessions } = projectOf(input, env);
    return withoutSecrets({ work: jsonNames(join(sessions, "work-queue")).flatMap(scope => WorkQueue.open(sessions, scope).items().map(item => ({ scope, ...item }))), messages: waitingMessages(sessions) });
  } },
  "evals.list": { write: false, about: "Risultati delle prove sui plugin, dal piu' recente", fields: {}, run: (_input, env) => withoutSecrets({ evals: evaluations(env) }) },
  "knowledge.list": { write: false, about: "Mappe del codice di un progetto, con le note", fields: PROJECT, run: (input, env) => {
    const { sessions } = projectOf(input, env), catalog = new CodeWikiCatalog(join(sessions, ".."));
    return withoutSecrets({ maps: catalog.names().flatMap(name => {
      const map = catalog.load(name);
      return map ? [{ name, base: map.base, builtAt: map.refreshedAt ?? map.builtAt, files: new Set(map.nodes.map(({ file }) => file)).size, elements: map.nodes.length, links: map.edges.length, notes: map.notes }] : [];
    }) });
  } },
  "learnings.list": { write: false, about: "Cio' che Talos ha imparato su chi lavora in un progetto", fields: PROJECT, run: (input, env) => withoutSecrets({ facts: readUserProfile(projectOf(input, env).sessions).facts }) },
  "learnings.remove": { write: true, about: "Dimentica una cosa imparata", fields: { ...PROJECT, id: "id da learnings.list" }, run: (input, env) => {
    const { sessions } = projectOf(input, env), id = requiredText(input, "id");
    if (!readUserProfile(sessions).facts.some(fact => fact.id === id)) throw new EnterpriseError(`voce sconosciuta: ${id}`, "not_found");
    if (!forgetUserFact(sessions, id).removed) throw new EnterpriseError("non riesco a salvare il profilo");
    return { id };
  } },
  "sessions.open": { write: false, about: "Talos aperti ora nel terminale e quali aspettano una risposta", fields: {}, run: async (_input, env) => withoutSecrets({ sessions: await Promise.all(listLiveInstances(env).map(openSession)) }) },
  "health.read": { write: false, about: "Controllo di Talos: programma, impostazioni, accessi e modello", fields: { project: "facoltativo" }, run: (input, env) => {
    const { folder } = placeOf(input, env), project = optionalText(input, "project");
    return withoutSecrets({ ...runDoctor({ cwd: folder, env }), ...(project ? { project } : {}) });
  } },
};
