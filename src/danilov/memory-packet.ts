import { sanitizeText } from "../core/text-sanitize.js";
import { listMemoryScopes, type MemoryEvent } from "./memory-store.js";
import { ContextStoreReader } from "./context-store-reader.js";
import { packetEventsWithoutMirrors } from "./context-packet-mirrors.js";
import type { CastlePlan } from "./plan-store.js";
import type { RoomRecord } from "./room-memory.js";
import { type Vision, visionCompleteness } from "./vision.js";
import { listContextMemoryScopes } from "./context-fabric.js";


export interface MemoryPacketInput {
  readonly sessionDir: string;
  readonly scopeId: string;
  readonly planScopeId?: string;
  readonly maxChars?: number;
  readonly recentLimit?: number;
  readonly projectScopeLimit?: number;
  readonly projectKey?: string;
  readonly projectScopes?: readonly string[];
}

interface Scoped<T> {
  readonly scopeId: string;
  readonly value: T;
}

export function buildMemoryPacket(input: MemoryPacketInput, reader = new ContextStoreReader(input.sessionDir)): string {
  const maxChars = input.maxChars && input.maxChars > 0 ? input.maxChars : 12_000;
  const recentLimit = input.recentLimit && input.recentLimit > 0 ? input.recentLimit : 10;
  const projectScopeLimit = input.projectScopeLimit && input.projectScopeLimit > 0 ? input.projectScopeLimit : 6;
  const rooms = selectFrontierRooms(reader.rooms(input.scopeId));
  const localPlan = reader.plan(input.scopeId);
  const castles = (!input.planScopeId || input.planScopeId === input.scopeId
    ? localPlan : reader.plan(input.planScopeId)) ?? [];
  const visions = reader.visions(input.scopeId);
  const allowedScopes = !input.projectScopes && input.projectKey
    ? new Set(listContextMemoryScopes(input.sessionDir, input.projectKey))
    : null;
  const projectScopes = input.projectScopes ?? listMemoryScopes(input.sessionDir, {
    excludeScope: input.scopeId,
    limit: allowedScopes ? 10_000 : projectScopeLimit,
  }).filter((scope) => !allowedScopes || allowedScopes.has(scope)).slice(0, projectScopeLimit);
  const projectRooms = projectScopes.flatMap(scopeId => reader.rooms(scopeId).slice(-2).map(value => ({ scopeId, value }))).slice(0, 8);
  const projectCastles = projectScopes.flatMap(scopeId => (reader.plan(scopeId) ?? []).slice(0, 2).map(value => ({ scopeId, value }))).slice(0, 8);
  const projectVisions = projectScopes.flatMap(scopeId => reader.visions(scopeId).slice(0, 2).map(value => ({ scopeId, value }))).slice(0, 5);
  const localEvents = reader.events(input.scopeId);
  const scopedEvents = projectScopes.flatMap(scopeId => reader.events(scopeId).map(value => ({ scopeId, value })));
  const allEvents = [...localEvents.map(value => ({ scopeId: input.scopeId, value })), ...scopedEvents];
  const displayedRooms = [...rooms.map(value => ({ scopeId: input.scopeId, value })), ...projectRooms];
  const filtered = packetEventsWithoutMirrors(allEvents, displayedRooms);
  const events = recentEvents(filtered.filter(e => e.scopeId === input.scopeId).map(e => e.value), recentLimit)
    .map(value => ({ scopeId: input.scopeId, value }));
  const projectEvents = filtered.filter(e => e.scopeId !== input.scopeId && !isSuperseded(e.value))
    .sort((a, b) => b.value.createdAt - a.value.createdAt || b.value.id.localeCompare(a.value.id)).slice(0, recentLimit);
  const hasProject = Boolean(projectRooms.length || projectCastles.length || projectVisions.length || projectEvents.length);

  if (!rooms.length && !castles.length && !visions.length && !events.length && !hasProject) return "";

  const lines: string[] = [
    "[TALOS_MEMORY_PACKET]",
    "INDICE",
    "1 = frontiera",
    "2 = piano",
    "3 = vision",
    "4 = eventi",
    "5 = working_set_progetto",
    "",
    "DEFINIZIONI",
    ...frontierRows(rooms),
    ...planRows(castles),
    ...visionRows(visions),
    ...projectRows(projectRooms, projectCastles, projectVisions),
    ...eventRows([...events, ...projectEvents]),
    "",
    "RELAZIONI",
    "@R-memory: @frontiera -> recall  [ dettaglio recuperabile via tool recall ]",
    "@R-plan: @piano -> azione  [ usa lo stato del piano per non duplicare lavoro ]",
    "@R-vision: @vision -> decisioni  [ ogni scelta deve restare allineata alla stella polare ]",
    "@R-project: @working_set_progetto -> continuita  [ recupera il contesto operativo dalle sessioni recenti ]",
    "",
    "OUTPUT: contesto memoria unificato; usa recall per dettaglio e aggiorna piano/note/vision quando cambia lo stato.",
  ];

  return clampMemoryPacket(lines.filter(Boolean).join("\n"), maxChars);
}

function selectFrontierRooms(rooms: readonly RoomRecord[]): readonly RoomRecord[] {
  const byLevel = new Map<number, RoomRecord>();
  for (const room of rooms) if (!byLevel.has(room.level)) byLevel.set(room.level, room);
  const picked = [...byLevel.values(), ...rooms.slice(-8)];
  return [...new Map(picked.map((room) => [room.room, room])).values()].slice(-10);
}

function frontierRows(rooms: readonly RoomRecord[]): readonly string[] {
  if (!rooms.length) return ["@frontiera[vuota]: nessuna attivita indicizzata"];
  return rooms.map((r) => `@frontiera[${r.room}]: level=${r.level}, title="${packetQuote(r.title)}", termini=${r.terms.slice(0, 6).join(",")}${r.attachments?.length ? `, allegati=${r.attachments.length}, recupero=recall rooms=["${r.room}"] attachments=true` : ''}`);
}

function planRows(castles: readonly CastlePlan[]): readonly string[] {
  if (!castles.length) return ["@piano[vuoto]: nessun gruppo attivo"];
  const ordered = [...castles].sort((a, b) =>
    Number(b.tasks.some((task) => task.status !== "completed")) - Number(a.tasks.some((task) => task.status !== "completed")));
  return ordered.flatMap((castle) => {
    const tasks = [...castle.tasks]
      .sort((a, b) => Number(a.status === "completed") - Number(b.status === "completed") || a.bit - b.bit)
      .slice(0, 8)
      .map((t) => `@task[${castle.slug}/${t.id}]: status=${t.status}, title="${packetQuote(t.title)}"`);
    return [`@plan[${castle.slug}]: title="${packetQuote(castle.title)}", target=${castle.maskTarget}, attivita=${castle.tasks.length}${castle.after?.trim() ? `, after="${packetQuote(castle.after)}"` : ""}`, ...tasks];
  }).slice(0, 32);
}

function visionRows(visions: readonly Vision[]): readonly string[] {
  if (!visions.length) return ["@vision[vuota]: nessuna Vision persistita"];
  return visions.slice(0, 5).map((v) => {
    const c = visionCompleteness(v);
    return `@vision[${v.taskId}]: goal="${packetQuote(v.goal)}", ready=${c.productionReady}, core=${c.coreBuilt}/${c.coreTotal}, readiness=${c.readinessMet}/${c.readinessTotal}`;
  });
}

function projectRows(
  rooms: readonly Scoped<RoomRecord>[],
  castles: readonly Scoped<CastlePlan>[],
  visions: readonly Scoped<Vision>[],
): readonly string[] {
  if (!rooms.length && !castles.length && !visions.length) return ["@working_set_progetto[vuoto]: nessun contesto recente da altre sessioni"];
  return [
    "[WORKING_SET_PROGETTO]",
    ...rooms.map((r) => `@project_frontiera[${r.scopeId}/${r.value.room}]: level=${r.value.level}, title="${packetQuote(r.value.title)}"`),
    ...castles.flatMap((c) => [
      `@project_plan[${c.scopeId}/${c.value.slug}]: title="${packetQuote(c.value.title)}", target=${c.value.maskTarget}, attivita=${c.value.tasks.length}${c.value.after?.trim() ? `, after="${packetQuote(c.value.after)}"` : ""}`,
      ...c.value.tasks.slice(0, 4).map((t) => `@project_task[${c.scopeId}/${c.value.slug}/${t.id}]: status=${t.status}, title="${packetQuote(t.title)}"`),
    ]),
    ...visions.map((v) => `@project_vision[${v.scopeId}/${v.value.taskId}]: goal="${packetQuote(v.value.goal)}"`),
  ].slice(0, 48);
}

function eventRows(events: readonly Scoped<MemoryEvent>[]): readonly string[] {
  if (!events.length) return ["@eventi[vuoti]: nessun evento recente"];
  return events.map(({ scopeId, value: e }) => `@evento[${scopeId}/${e.id}]: type=${e.type}, domain=${e.domain}, subject=${packetQuote(e.subject, 80)}, summary="${packetQuote(e.summary, 160)}"`);
}

function recentEvents(events: readonly MemoryEvent[], limit: number): readonly MemoryEvent[] {
  return [...events]
    .filter((e) => !isSuperseded(e))
    .sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id))
    .slice(0, limit);
}

function isSuperseded(event: MemoryEvent): boolean {
  const status = typeof event.payload?.["status"] === "string" ? (event.payload["status"] as string) : "active";
  return status === "superseded" || status === "archived" || typeof event.payload?.["supersededBy"] === "string";
}

function packetQuote(value: string, max = 120): string {
  const oneLine = sanitizeText(value).replace(/\s+/g, " ").trim().replace(/"/g, "'");
  return oneLine.length > max ? oneLine.slice(0, max - 1).trimEnd() + "..." : oneLine;
}

export function clampMemoryPacket(value: string, max: number): string {
  if (value.length <= max) return value;
  const marker = "\n...[memory-packet-troncato]";
  const target = Math.max(0, max - marker.length);
  const prefix = value.slice(0, target);
  const boundary = prefix.lastIndexOf("\n");
  return `${boundary > target * 0.7 ? prefix.slice(0, boundary) : prefix}${marker}`;
}
