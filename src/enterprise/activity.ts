import { archiveSession } from "../core/session-fork.js";
import { Session, listSessions } from "../core/session.js";
import { writeTrustDecision } from "../core/trust.js";
import { historyEntries } from "../rpc/history.js";
import { readUsageHistory } from "../tui/usage-history.js";
import { EnterpriseError } from "./errors.js";
import { withoutSecrets } from "./hidden-values.js";
import { chatOf } from "./memory.js";
import { optionalCount, requiredFlag, requiredText, type Operations } from "./operation.js";
import { placeOf, projectOf } from "./projects.js";

const PROJECT = { project: "id da memory.projects" }, CHAT = { ...PROJECT, chat: "id da chats.list" };

export const activityOperations: Operations = {
  "chats.list": { write: false, about: "Chat di un progetto", fields: PROJECT, run: (input, env) => ({ chats: withoutSecrets(listSessions(projectOf(input, env).sessions, { includeArchived: true })) }) },
  "chats.read": { write: false, about: "Messaggi di una chat, a pagine", fields: { ...CHAT, offset: "da next", limit: "al massimo 500" }, run: (input, env) => {
    const { project, chat } = chatOf(input, env), session = Session.load(project.sessions, chat, { cold: true }), entries = historyEntries(session.history(), undefined, 0);
    const offset = optionalCount(input, "offset", 0, Number.MAX_SAFE_INTEGER), end = offset + Math.max(1, optionalCount(input, "limit", 100, 500));
    return withoutSecrets({ name: session.name, entries: entries.slice(offset, end), total: entries.length, ...(end < entries.length ? { next: end } : {}) });
  } },
  "chats.rename": { write: true, about: "Cambia il nome di una chat", fields: { ...CHAT, name: "nome nuovo" }, run: (input, env) => {
    const { project, chat } = chatOf(input, env), name = requiredText(input, "name").replace(/\s+/g, " ").trim().slice(0, 200);
    Session.load(project.sessions, chat, { cold: true }).setName(name);
    return { chat, name };
  } },
  "chats.archive": { write: true, about: "Archivia una chat o la riporta fra quelle visibili", fields: { ...CHAT, archived: "true o false" }, run: (input, env) => {
    const { project, chat } = chatOf(input, env), archived = requiredFlag(input, "archived");
    if (archived) archiveSession(project.sessions, chat);
    else Session.load(project.sessions, chat, { cold: true }).setArchived(false);
    return { chat, archived };
  } },
  "usage.read": { write: false, about: "Consumi di un progetto per giorno, modello e provider; il costo e' solo quello dichiarato dai provider", fields: PROJECT, run: async (input, env) => {
    let reportedCostUsd = 0;
    const usage = await readUsageHistory(projectOf(input, env).sessions, undefined, undefined, record => { reportedCostUsd += record.usage?.costUsd ?? 0; });
    return { ...usage, days: Object.fromEntries(usage.days), providers: Object.fromEntries(usage.providers), models: Object.fromEntries(usage.models), reportedCostUsd };
  } },
  "projects.trust": { write: true, about: "Dichiara fidata o no la cartella di un progetto: se fidata, le sue skill, estensioni e regole sono attive", fields: { ...PROJECT, trusted: "true o false" }, run: (input, env) => {
    const { scope, folder } = placeOf(input, env), trusted = requiredFlag(input, "trusted");
    if (scope !== "project") throw new EnterpriseError("manca project");
    writeTrustDecision(env, folder, trusted ? "trust" : "deny");
    return { folder, trusted };
  } },
};
