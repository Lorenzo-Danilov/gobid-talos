import { existsSync } from "node:fs";
import { deleteMemory, listMemories, readMemory, saveMemory } from "../core/project-memory.js";
import { containsSecret } from "../core/secrets.js";
import { listSessions } from "../core/session.js";
import { MemoryStore, type MemoryEvent } from "../gobidgroup/memory-store.js";
import { EnterpriseError } from "./errors.js";
import { withoutSecrets } from "./hidden-values.js";
import { chatGraph, eventsGraph, notesGraph } from "./memory-graph.js";
import { optionalCount, optionalText, requiredText, textList, type OperationInput, type Operations } from "./operation.js";
import { projectOf, projects, type Project } from "./projects.js";
import { recallMap } from "./recall-map.js";

export interface ChatEvent { readonly id: string; readonly type: string; readonly domain: string; readonly subject: string; readonly summary: string; readonly body: string; readonly links: MemoryEvent["links"]; readonly at: number }

const publicEvent = ({ id, type, domain, subject, summary, body, links, createdAt }: MemoryEvent): ChatEvent => withoutSecrets({ id, type, domain, subject, summary, body, links, at: createdAt });

export function chatOf(input: OperationInput, env: NodeJS.ProcessEnv): { readonly project: Project; readonly chat: string } {
  const project = projectOf(input, env), chat = requiredText(input, "chat");
  if (!existsSync(project.sessions) || !listSessions(project.sessions, { includeArchived: true }).some(({ id }) => id === chat)) throw new EnterpriseError(`chat sconosciuta: ${chat}`, "not_found");
  return { project, chat };
}

export function chatMemory(input: OperationInput, env: NodeJS.ProcessEnv): { readonly newer: (after?: string) => readonly ChatEvent[] } {
  const { project, chat } = chatOf(input, env), store = MemoryStore.open(project.sessions, chat);
  return { newer: after => {
    store.refresh();
    const events = store.all(), at = after === undefined ? -1 : events.findIndex(event => event.id === after);
    if (after !== undefined && at < 0) throw new EnterpriseError(`ricordo sconosciuto: ${after}`, "not_found");
    return events.slice(at + 1).map(publicEvent);
  } };
}

function addToChat(input: OperationInput, env: NodeJS.ProcessEnv): unknown {
  const { project, chat } = chatOf(input, env), subject = requiredText(input, "subject"), summary = requiredText(input, "summary"), body = optionalText(input, "body") ?? "", app = requiredText(input, "app");
  if (containsSecret([subject, summary, body, app].join("\n"))) throw new EnterpriseError("il ricordo sembra contenere un segreto: non salvarlo");
  if (body.length > 20_000 || summary.length > 1000 || subject.length > 300 || app.length > 100) throw new EnterpriseError("ricordo troppo lungo");
  return publicEvent(MemoryStore.open(project.sessions, chat).append({ type: "app.note", domain: "notes", subject, summary, body, terms: textList(input, "terms"),
    links: textList(input, "links").map(target => ({ rel: "linked", target })), payload: { app } }));
}

const PROJECT = { project: "id da memory.projects" }, CHAT = { ...PROJECT, chat: "id da chats.list" };

export const memoryOperations: Operations = {
  "memory.projects": { write: false, about: "Progetti con memorie o chat", fields: {}, run: (_input, env) => ({ projects: projects(env).map(({ id, folder, memory }) => ({ id, ...(folder ? { folder } : {}), memories: listMemories(memory).length })) }) },
  "memory.list": { write: false, about: "Memorie di un progetto", fields: PROJECT, run: (input, env) => ({ memories: withoutSecrets(listMemories(projectOf(input, env).memory).map(({ body: _body, ...note }) => note)) }) },
  "memory.read": { write: false, about: "Una memoria del progetto", fields: { ...PROJECT, name: "nome" }, run: (input, env) => {
    const name = requiredText(input, "name"), found = readMemory(projectOf(input, env).memory, name);
    if (!found) throw new EnterpriseError(`memoria sconosciuta: ${name}`, "not_found");
    return withoutSecrets(found);
  } },
  "memory.save": { write: true, about: "Crea o aggiorna una memoria del progetto; i link si scrivono [[nome]]", fields: { ...PROJECT, name: "nome", description: "una riga", type: "user, feedback, project o reference", body: "testo", source: "da dove arriva", supersedes: "memorie sostituite" }, run: (input, env) => {
    const { file: _file, ...saved } = saveMemory(projectOf(input, env).memory, { name: requiredText(input, "name"), description: requiredText(input, "description"), type: requiredText(input, "type"), body: requiredText(input, "body"),
      source: optionalText(input, "source") ?? "applicazione aziendale", supersedes: textList(input, "supersedes") });
    return saved;
  } },
  "memory.remove": { write: true, about: "Elimina una memoria del progetto", fields: { ...PROJECT, name: "nome" }, run: (input, env) => {
    const name = requiredText(input, "name");
    if (!deleteMemory(projectOf(input, env).memory, name)) throw new EnterpriseError(`memoria sconosciuta: ${name}`, "not_found");
    return { name };
  } },
  "memory.graph": { write: false, about: "Grafo a pagine: delle memorie del progetto, o di una chat se la indichi", fields: { ...PROJECT, chat: "id da chats.list, facoltativo", offset: "da next", limit: "nodi per pagina, al massimo 1000" }, run: (input, env) => {
    const range = { offset: optionalCount(input, "offset", 0, Number.MAX_SAFE_INTEGER), limit: Math.max(1, optionalCount(input, "limit", 200, 1000)) };
    if (input["chat"] === undefined) return withoutSecrets(notesGraph(listMemories(projectOf(input, env).memory), range));
    const { project, chat } = chatOf(input, env);
    return withoutSecrets(chatGraph(project.sessions, chat, range, env) ?? eventsGraph(MemoryStore.open(project.sessions, chat).all(), range));
  } },
  "memory.map": { write: false, about: "Grafo a pagine di tutto cio' che Talos puo' richiamare in un progetto: memorie, chat, attivita', compiti, note, decisioni e file", fields: { ...PROJECT, offset: "da next", limit: "nodi per pagina, al massimo 1000" }, run: async (input, env) =>
    withoutSecrets(await recallMap(projectOf(input, env), { offset: optionalCount(input, "offset", 0, Number.MAX_SAFE_INTEGER), limit: Math.max(1, optionalCount(input, "limit", 1000, 1000)) })) },
  "chats.memory": { write: false, about: "Ricordi di una chat in ordine, per leggerli a pezzi", fields: { ...CHAT, after: "ultimo id gia' letto", limit: "al massimo 1000" }, run: (input, env) => {
    const events = chatMemory(input, env).newer(optionalText(input, "after")), limit = Math.max(1, optionalCount(input, "limit", 200, 1000));
    return { events: events.slice(0, limit), more: events.length > limit };
  } },
  "chats.remember": { write: true, about: "Aggiunge un ricordo a una chat, collegato ad altri; entra nel grafo alla richiesta successiva", fields: { ...CHAT, app: "chi lo scrive", subject: "argomento", summary: "una riga", body: "testo", links: "id collegati", terms: "parole chiave" }, run: addToChat },
};
