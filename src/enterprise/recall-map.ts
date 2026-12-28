import { statSync } from "node:fs";
import { join } from "node:path";
import { setImmediate as breathe } from "node:timers/promises";
import { listMemories } from "../core/project-memory.js";
import { listSessions } from "../core/session.js";
import { isRecord } from "../core/values.js";
import { ContractStore } from "../gobidgroup/contract-memory.js";
import { DecisionStore } from "../gobidgroup/decision-promotion.js";
import { MemoryStore, listMemoryScopes, type MemoryEvent } from "../gobidgroup/memory-store.js";
import { linkedNames, pageOf, type GraphEdge, type GraphNode, type GraphPage, type GraphRange } from "./memory-graph.js";
import type { Project } from "./projects.js";

interface FileFacts { readonly path: string; readonly changes: number; readonly at: number; readonly latest: readonly string[]; readonly owners: readonly string[] }
interface ChatPart { readonly nodes: readonly GraphNode[]; readonly edges: readonly GraphEdge[]; readonly files: readonly FileFacts[] }

const MAX_TEXT = 3000, LATEST = 8, LOGS = [".jsonl", ".memory.events.jsonl", ".decisions.jsonl", ".contracts.jsonl"], TASK = /^.+\/T\d+$/;
const ORDER = ["memory", "chat", "decision", "contract", "note", "room", "task", "file"];
const kept = new Map<string, { readonly stamp: string; readonly part: ChatPart }>();

const short = (text: string): string => text.length > MAX_TEXT ? text.slice(0, MAX_TEXT) + "…" : text;
const chatNode = (chat: string): string => "chat:" + chat;
const fileNode = (path: string): string => "file:" + path;

function stampOf(sessions: string, chat: string): string {
  return LOGS.map(ending => { try { const { size, mtimeMs } = statSync(join(sessions, chat + ending)); return `${size}:${mtimeMs}`; } catch { return ""; } }).join("|");
}

function roomText(body: string): string {
  const at = body.indexOf("\nOUTPUT:");
  return short(at < 0 ? body : body.slice(at + 8).trim());
}

function roomNode(chat: string, { subject, summary, body, payload, createdAt }: MemoryEvent): GraphNode {
  const room = isRecord(payload["room"]) ? payload["room"] : {}, title = typeof room["title"] === "string" ? room["title"] : summary;
  return { id: `room:${chat}:${subject}`, kind: "room", label: title || subject, text: roomText(body), at: createdAt };
}

function taskNodes(chat: string, events: readonly MemoryEvent[]): readonly GraphNode[] {
  const titles = new Map<string, string>(), lists = new Map<string, string>(), steps = new Map<string, MemoryEvent[]>();
  for (const event of events) {
    if (event.type === "plan.castle.set") lists.set(event.subject, event.summary);
    if (event.type === "plan.castle.set" || event.type === "plan.tasks.added") for (const [, id, title] of event.body.matchAll(/^(T\d+): (.*?)(?: \[\w+\])?$/gm)) {
      const task = `${event.subject}/${id}`;
      titles.set(task, title!);
      steps.set(task, [...steps.get(task) ?? [], event]);
    }
    if ((event.type === "plan.task.evidence" || event.type === "plan.task.marked") && TASK.test(event.subject)) steps.set(event.subject, [...steps.get(event.subject) ?? [], event]);
  }
  return [...steps].map(([task, seen]) => {
    const list = lists.get(task.slice(0, task.lastIndexOf("/"))), told = seen.filter(({ type }) => type.startsWith("plan.task.")).map(({ summary }) => summary).filter((line, index, lines) => line !== lines[index - 1]).slice(-LATEST);
    return { id: `task:${chat}:${task}`, kind: "task", label: titles.get(task) ?? task, text: short([list ? "Lista: " + list : "", ...told].filter(Boolean).join("\n")), at: seen.at(-1)!.createdAt };
  });
}

function fileFacts(chat: string, events: readonly MemoryEvent[]): readonly FileFacts[] {
  const files = new Map<string, FileFacts>();
  let open = new Set<string>();
  const own = (owner: string): void => {
    for (const path of open) { const facts = files.get(path)!; if (!facts.owners.includes(owner)) files.set(path, { ...facts, owners: [...facts.owners, owner] }); }
    open = new Set();
  };
  for (const event of events) {
    const path = event.domain === "code" ? event.payload["file"] : undefined;
    if (typeof path === "string" && path) {
      const before = files.get(path);
      files.set(path, { path, changes: (before?.changes ?? 0) + 1, at: event.createdAt, latest: [...before?.latest ?? [], event.summary].slice(-LATEST), owners: before?.owners ?? [] });
      open.add(path);
    } else if (event.type === "room.closed") own(`room:${chat}:${event.subject}`);
  }
  own(chatNode(chat));
  return [...files.values()];
}

function readChat(sessions: string, chat: string): ChatPart {
  const events = MemoryStore.open(sessions, chat).all();
  const notes = events.filter(({ type }) => type === "note.added"), tasks = taskNodes(chat, events), known = new Set(tasks.map(({ id }) => id));
  const nodes: readonly GraphNode[] = [
    ...events.filter(({ type }) => type === "room.closed").map(event => roomNode(chat, event)), ...tasks,
    ...notes.map(({ id, summary, body, createdAt }) => ({ id: `note:${chat}:${id}`, kind: "note", label: summary, text: short(body), at: createdAt })),
    ...DecisionStore.open(sessions, chat).all().map(({ id, decision, context, createdAt }) => ({ id: `decision:${chat}:${id}`, kind: "decision", label: decision, text: short(context), at: createdAt })),
    ...ContractStore.open(sessions, chat).all().map(({ id, subject, summary, createdAt }) => ({ id: `contract:${chat}:${id}`, kind: "contract", label: summary || subject, text: subject, at: createdAt })),
  ];
  const about = notes.flatMap(({ id, subject }) => known.has(`task:${chat}:${subject}`) ? [{ from: `note:${chat}:${id}`, to: `task:${chat}:${subject}`, kind: "about" }] : []);
  return { nodes, edges: [...nodes.map(({ id }) => ({ from: id, to: chatNode(chat), kind: "inside" })), ...about], files: fileFacts(chat, events) };
}

async function chatPart(sessions: string, chat: string): Promise<ChatPart> {
  const key = join(sessions, chat), stamp = stampOf(sessions, chat), saved = kept.get(key);
  if (saved?.stamp === stamp) return saved.part;
  await breathe();
  const part = readChat(sessions, chat);
  kept.set(key, { stamp, part });
  return part;
}

function mergedFiles(parts: readonly ChatPart[]): readonly FileFacts[] {
  const files = new Map<string, FileFacts>();
  for (const facts of parts.flatMap(part => part.files).toSorted((left, right) => left.at - right.at)) {
    const before = files.get(facts.path);
    files.set(facts.path, before ? { ...facts, changes: before.changes + facts.changes, latest: [...before.latest, ...facts.latest].slice(-LATEST), owners: [...before.owners, ...facts.owners] } : facts);
  }
  return [...files.values()].toSorted((left, right) => right.at - left.at);
}

function citedFiles(files: readonly FileFacts[]): (text: string) => readonly string[] {
  const paths = new Set(files.map(({ path }) => path)), names = new Map<string, string | undefined>();
  for (const path of paths) { const name = path.slice(path.lastIndexOf("/") + 1); names.set(name, names.has(name) ? undefined : path); }
  return text => [...new Set([...text.matchAll(/[\w@][\w@./-]*\.\w{1,5}\b/g)].flatMap(([word]) => paths.has(word) ? [word] : names.get(word) ?? []))];
}

export async function recallMap(project: Project, range: GraphRange): Promise<GraphPage> {
  const { sessions, memory } = project, chats = new Map(listSessions(sessions, { includeArchived: true }).map(chat => [chat.id, chat]));
  const scopes = [...new Set([...chats.keys(), ...listMemoryScopes(sessions, { limit: Number.MAX_SAFE_INTEGER })])], parts: ChatPart[] = [];
  for (const scope of scopes) parts.push(await chatPart(sessions, scope));
  const notes = listMemories(memory), files = mergedFiles(parts), cited = citedFiles(files);
  const nodes: readonly GraphNode[] = [
    ...notes.map(({ name, description, body }) => ({ id: "memory:" + name, kind: "memory", label: name, text: short(description + "\n\n" + body) })),
    ...scopes.map(scope => { const chat = chats.get(scope); return { id: chatNode(scope), kind: "chat", label: chat ? chat.name ?? (chat.preview || "Senza nome") : "Lavoro di un collaboratore", text: chat?.name ? chat.preview : "", ...(chat ? { at: chat.updatedAt } : {}) }; }),
    ...parts.flatMap(part => part.nodes),
    ...files.map(({ path, changes, at, latest }) => ({ id: fileNode(path), kind: "file", label: path, text: short(`Modifiche registrate: ${changes}. Le ultime:\n${latest.join("\n")}`), at })),
  ].toSorted((left, right) => ORDER.indexOf(left.kind) - ORDER.indexOf(right.kind));
  const edges: readonly GraphEdge[] = [
    ...notes.flatMap(({ name, body, supersedes = [] }) => [
      ...linkedNames(body).map(to => ({ from: "memory:" + name, to: "memory:" + to, kind: "linked" })), ...supersedes.map(to => ({ from: "memory:" + name, to: "memory:" + to, kind: "replaces" })),
      ...cited(body).map(path => ({ from: "memory:" + name, to: fileNode(path), kind: "cites" })),
    ]),
    ...parts.flatMap(part => part.edges), ...files.flatMap(({ path, owners }) => owners.map(to => ({ from: fileNode(path), to, kind: "changed" }))),
  ];
  const { shown, rest } = pageOf(nodes, range), here = new Set(shown.map(({ id }) => id));
  return { source: "everything", nodes: shown, edges: edges.filter(({ from }) => here.has(from)), groups: [], ...rest };
}
