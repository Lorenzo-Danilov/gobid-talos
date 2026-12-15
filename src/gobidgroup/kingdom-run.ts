import type {DelegationContext,WorkerTurnReport} from "./agent-delegation.js";
import {trackAgentStart} from "../core/agent-start.js";
import { editFragments } from "../tools/builtin.js";

import { isAbsolute, resolve } from "node:path";
import type { AgentEvent, EventSink, KingdomCastleInfo, KingdomVassalSummary, ToolContext } from "../core/types.js";
import type { Harness } from "../core/bootstrap.js";
import { RoomMemory } from "./room-memory.js";
import { kingdomBus } from "./kingdom-bus.js";
import { kingdomLive } from "./kingdom-live.js";
import { resolveKingdomBus } from "./kingdom-channel.js";
import {
  collectConflicts,
  formatConflictList,
  runKingdomWarm,
  warmConcurrency,
  type CastleSpec,
  type VassalReport,
} from "./kingdom.js";
import { AGENT_ASSIGNMENT, registerTeam, updateTeamMember } from "./team-session.js";
import { worktreeMode } from "./worktree.js";
import type { FileCoordinationContext } from "../core/file-coordination.js";

export interface KingdomRunInput {
  readonly delegation?:DelegationContext;
  readonly onWorkerComplete?:(slug:string,report:WorkerTurnReport)=>void;
  readonly kingdomId?: string;
  readonly resumeSessions?: Readonly<Record<string, string>>;
  readonly retainSessions?: boolean | "queued";
  readonly onWorkerEvent?: (slug: string, event: AgentEvent) => void;
  readonly harness: Harness;
  readonly castles: readonly CastleSpec[];
  readonly signal: AbortSignal;
  readonly sink: EventSink;
  readonly confirm: (action: string, detail: string) => Promise<boolean>;
  readonly ask?: ToolContext["ask"];
  readonly fileCoordination?: FileCoordinationContext;
  readonly env?: NodeJS.ProcessEnv;
  readonly baseBranch?: string;
  readonly detach?: boolean;
  readonly resume?: boolean;
  readonly notify?: boolean;
}

export function agentNotification(slug: string, report: { readonly ok: boolean; readonly summary: string; readonly error?: string }): string {
  const result = (report.ok ? report.summary : report.error || report.summary || "incarico non completato").trim().slice(0, 4500);
  return `<task-notification>\n<agent>${slug}</agent>\n<status>${report.ok ? "completed" : "failed"}</status>\n`
    + `<result>\n${result}\n</result>\n</task-notification>\n`
    + `Per continuarlo con il suo contesto: send_message to="${slug}". Risultati completi: team_report.`;
}

const LABEL_MAX = 60;
const SUMMARY_MAX = 300;
const SAY_FLUSH_CHARS = 480;
const SAY_MAX = 4000;
const TOOL_OUTPUT_MAX = 900;
const SHELL_COMMAND_MAX = 1200;
let kingdomRunSequence = 0;

export async function runKingdomForHost(input: KingdomRunInput): Promise<string> {
  const { harness, signal, sink, confirm } = input;
  const castles=input.castles.map(trackAgentStart);
  const env = input.env ?? process.env;
  kingdomRunSequence = (kingdomRunSequence + 1) % 0xfffff;
  const kingdomId = input.kingdomId ?? `kw-${harness.session.id}-${Date.now().toString(36)}-${kingdomRunSequence.toString(36)}`;
  const concurrency = warmConcurrency(env);
  const worktree = worktreeMode(env);
  const parentChannel = input.notify ? harness.workspaceSession : undefined;

  if (!(input.resume && input.kingdomId)) {
    kingdomBus.clear(kingdomId);
    kingdomLive.clear(kingdomId);
    try {
      resolveKingdomBus(env, harness.config.sessionDir).clear(kingdomId);
    } catch {
    }
  }

  const info: readonly KingdomCastleInfo[] = castles.map((c) => ({
    slug: c.slug,
    goal: c.goal,
    after: [...(c.after ?? [])],
    ...(c.parent ? { parent: c.parent } : {}),
    ...(c.role ? { role: c.role } : {}),
    ...(c.castle ? { castle: c.castle } : {}),
    ...(c.tasks?.length ? { tasks: [...c.tasks] } : {}),
    ...(c.model ? { model: c.model } : {}),
    ...(c.effort ? { effort: c.effort } : {}),
    ...(c.tools ? { tools: c.tools } : {}),
  }));
  sink({ type: "kingdom", phase: "start", kingdomId, concurrency, worktree, castles: info });
  for (const castle of castles) {
    sink({
      type: "kingdom",
      phase: "message",
      kind: "assignment",
      from: castle.parent?.trim() || "orchestratore",
      to: castle.slug,
      text: `Task assegnato: ${squeezeLine(castle.goal, 900)}`,
      ...(castle.castle ? { workstreamId: castle.castle } : {}),
      ...(castle.tasks?.[0] ? { taskRef: String(castle.tasks[0]) } : {}),
    });
  }

  const started = new Set<string>();
  const nestedCalls = new Map<string, {
    readonly name: string;
    readonly input: Readonly<Record<string, unknown>>;
  }>();
  const nestedCallKey = (slug: string, id: string): string => `${slug}\u0000${id}`;
  const saying = new Map<string, string>();
  const spesa = new Map<string, { input: number; output: number; cost: number; turns: number }>();
  const flushSay = (slug: string): void => {
    const buffered = (saying.get(slug) ?? "").trim();
    saying.delete(slug);
    if (!buffered) return;
    sink({ type: "kingdom", phase: "say", slug, text: buffered.slice(0, SAY_MAX), at: Date.now() });
  };
  const onEvent = (slug: string, event: AgentEvent): void => {
    input.onWorkerEvent?.(slug, event);
    if (event.type === "usage") { sink({ ...event, record: { ...event.record, actor: event.record.actor ?? slug } }); return; }
    if (event.type === "kingdom") {
      if (event.phase !== "start" && event.phase !== "end") sink(event);
      return;
    }
    const slash = slug.lastIndexOf("/");
    const parent = slash > 0 ? slug.slice(0, slash) : input.delegation?.depth?castles.find(c=>c.slug===slug)?.parent??"":"";
    const route = slug.split("/").filter(Boolean);
    const assignment = {
      ...(route[0] && route.length > 1 ? { workstreamId: route[0] } : {}),
      ...(route[1] ? { taskRefs: [route[1]], parentTaskRef: route[1] } : {}),
    };
    if (!started.has(slug)) {
      started.add(slug);
      sink({
        type: "kingdom", phase: "vassal", slug, state: "start", ...(parent ? { parent } : {}), ...assignment,
      });
    }
    if (event.type === "text") {
      const buffered = (saying.get(slug) ?? "") + event.delta;
      const cut = buffered.length >= SAY_FLUSH_CHARS ? buffered.lastIndexOf("\n\n") : -1;
      if (cut > 0) {
        saying.set(slug, buffered.slice(cut + 2));
        const chunk = buffered.slice(0, cut).trim();
        if (chunk) sink({ type: "kingdom", phase: "say", slug, text: chunk.slice(0, SAY_MAX), at: Date.now() });
      } else if (buffered.length >= SAY_MAX) {
        saying.set(slug, "");
        sink({ type: "kingdom", phase: "say", slug, text: buffered.slice(0, SAY_MAX), at: Date.now() });
      } else {
        saying.set(slug, buffered);
      }
      return;
    }
    if (event.type === "user_message") {
      sink({
        type: "kingdom",
        phase: "inbox",
        slug,
        messageId: event.id,
        text: squeezeLine(event.text, 900),
        state: "read",
        at: Number(event.at) || Date.now(),
      });
      return;
    }
    if (event.type === "tool_call" || event.type === "turn_end" || event.type === "done" || event.type === "error") {
      flushSay(slug);
    }
    if (event.type === "turn_end" && event.usage) {
      const corrente = spesa.get(slug) ?? { input: 0, output: 0, cost: 0, turns: 0 };
      const prossimo = {
        input: corrente.input + (Number(event.usage.inputTokens) || 0),
        output: corrente.output + (Number(event.usage.outputTokens) || 0),
        cost: corrente.cost + (Number(event.usage.costUsd) || 0),
        turns: corrente.turns + 1,
      };
      spesa.set(slug, prossimo);
      sink({
        type: "kingdom",
        phase: "usage",
        slug,
        inputTokens: prossimo.input,
        outputTokens: prossimo.output,
        totalTokens: prossimo.input + prossimo.output,
        ...(prossimo.cost > 0 ? { costUsd: prossimo.cost } : {}),
        turns: prossimo.turns,
        at: Date.now(),
      });
    }
    if (event.type === "tool_call") {
      const arg = primaryArg(event.call.input);
      const command = shellCommandOf(event.call.name, event.call.input);
      sink({
        type: "kingdom",
        phase: "tool",
        slug,
        callId: event.call.id,
        tool: event.call.name,
        ...(arg ? { args: squeezeLine(arg, 240) } : {}),
        ...(command ? { command } : {}),
        state: "start",
        at: Date.now(),
      });
    }
    if (event.type === "tool_result") {
      const call = nestedCalls.get(nestedCallKey(slug, event.result.callId));
      sink({
        type: "kingdom",
        phase: "tool",
        slug,
        callId: event.result.callId,
        tool: call?.name ?? "",
        state: event.result.isError ? "error" : "ok",
        output: squeezeLine(String(event.result.output ?? ""), TOOL_OUTPUT_MAX),
        at: Date.now(),
      });
    }
    const mapped = vassalActivity(event);
    if (mapped) sink({
      type: "kingdom",
      phase: "vassal",
      slug,
      state: mapped.state,
      ...(mapped.label ? { label: mapped.label } : {}),
      ...(parent ? { parent } : {}),
      ...assignment,
    });
    if (event.type === "tool_call" && event.call.name === "team_say") {
      const rawTo = typeof event.call.input["to"] === "string" && event.call.input["to"]
        ? String(event.call.input["to"]) : "tutti";
      const to = parent
        && rawTo !== "tutti"
        && rawTo !== "orchestratore"
        && !rawTo.includes("/")
        && rawTo !== route[0]
        ? `${parent}/${rawTo}`
        : rawTo;
      sink({
        type: "kingdom",
        phase: "message",
        from: slug,
        to,
        kind: "message",
        text: squeezeLine(String(event.call.input["text"] ?? ""), 900),
        ...(slug.includes("/") ? {
          workstreamId: slug.split("/")[0],
          taskRef: slug.split("/")[1] ?? "",
        } : {}),
      });
    }
    if (event.type === "tool_call") {
      nestedCalls.set(nestedCallKey(slug, event.call.id), {
        name: event.call.name,
        input: event.call.input,
      });
    }
    if (event.type === "tool_result") {
      const key = nestedCallKey(slug, event.result.callId);
      const call = nestedCalls.get(key);
      nestedCalls.delete(key);
      if (!call || event.result.isError) return;
      const output = String(event.result.output ?? "");
      const workstreamId = String(call.input["castle"] ?? route[0] ?? "master").trim() || "master";
      const taskRef = String(call.input["task"] ?? route[1] ?? "").trim();
      if (call.name === "gobidgroup_mark" && taskRef && /^\[[^\]]+\]\s+T\d+/i.test(output)) {
        const rawStatus = String(call.input["status"] ?? "completed");
        const status = rawStatus === "pending" || rawStatus === "running" || rawStatus === "failed" ? rawStatus : "completed";
        sink({
          type: "kingdom",
          phase: "task",
          slug,
          workstreamId,
          taskRef,
          status,
          at: Date.now(),
        });
      } else if (call.name === "gobidgroup_note" && /^nota aggiunta a /i.test(output)) {
        const text = squeezeLine(String(call.input["note"] ?? ""), 900);
        if (text) {
          sink({
            type: "kingdom",
            phase: "note",
            slug,
            workstreamId,
            ...(taskRef ? { taskRef } : {}),
            text,
            at: Date.now(),
          });
        }
      } else if ((call.name === "write_file" || call.name === "edit_file")
        && /^(?:scritto|accodato|modificato):/i.test(output)) {
        const rawPath = String(call.input["path"] ?? "").trim();
        if (rawPath) {
          const target = isAbsolute(rawPath) ? rawPath : resolve(harness.config.cwd, rawPath);
          sink({
            type: "kingdom",
            phase: "file",
            slug,
            path: target,
            operation: call.name === "write_file" ? "write" : "edit",
            ...(workstreamId ? { workstreamId } : {}),
            ...(taskRef ? { taskRef } : {}),
            edit: editPayload(call.name, call.input),
          });
        }
      }
    }
  };

  const lavoro = (async (): Promise<VassalReport[]> => runKingdomWarm({
    harness,
    delegation:input.delegation,onWorkerComplete:input.onWorkerComplete,
    kingdomId,
    castles,
    signal,
    confirm,
    ask: input.ask,
    retainSessions: input.retainSessions,
    resumeSessions: input.resumeSessions,
    concurrency,
    onEvent,
    onMemberState: (slug, status, report) => {
      updateTeamMember(kingdomId, slug, { status, ...(report ? { summary: report.summary, error: report.error, artifacts: report.artifacts } : {}) });
      if (status === "failed") sink({ type: "kingdom", phase: "vassal", slug, state: "error", label: squeezeLine(report?.error ?? "incarico fallito", SUMMARY_MAX) });
      if (report && parentChannel) parentChannel.notify(slug, agentNotification(slug, report));
      if (report) {
        try {
          resolveKingdomBus(env, harness.config.sessionDir).post(kingdomId, slug, null,
            report.ok ? `Completato: ${report.summary.slice(0, 3000)}` : `Fallito: ${report.error ?? report.summary}`, Date.now());
        } catch { }
      }
    },
    worktree,
    ...(input.fileCoordination ? { fileCoordination: input.fileCoordination } : {}),
    ...(input.baseBranch ? { baseBranch: input.baseBranch } : {}),
    onNotice: (text) => sink({ type: "kingdom", phase: "notice", text }),
  }))().then(reports=>{for(const report of reports)if(!report.ok)castles.find(c=>c.slug===report.slug)?.onAgentStart?.({error:report.error??"Avvio agente fallito"});return reports;}).catch(error=>{for(const castle of castles)castle.onAgentStart?.({error:String(error instanceof Error?error.message:error)});throw error;});

  if (input.detach) {
    registerTeam({
      sessionDir: harness.config.sessionDir,
      id: kingdomId,
      sessionId: String(harness.session.id || ""),
      members: castles.map((c) => {
        const {onAgentStart,onAgentClose,startSignal,...assignment}=c;
        const effectiveAssignment = assignment.model
          ? assignment
          : { ...assignment, ...(harness.config.model ? { model: harness.config.model } : {}) };
        return ({
        [AGENT_ASSIGNMENT]:effectiveAssignment,...(input.delegation?.depth&&c.parent?{parentId:c.parent}:{}),
        slug: c.slug,
        ...(c.spawnedBy?{spawnedBy:c.spawnedBy}:{}),...(c.description?{description:c.description}:{}),
        role: String(c.role ?? "collaboratore"),
        mandate: squeezeLine(c.goal ?? "", 300),
        ...(c.after ? { after: c.after } : {}), ...(c.area ? { area: c.area } : {}),
        ...(c.castle ? { castle: c.castle } : {}), ...(c.tasks ? { tasks: c.tasks } : {}),
      });}),
      work: lavoro.then((reports) => chiudi(reports)),
      at: Date.now(),
      ...(input.resume ? { merge: true } : {}),
    });
    const elenco = castles.map((c) => `${c.slug}${c.role ? ` (${c.role})` : ""}`).join(", ");
    return `Squadra al lavoro: ${elenco}.
`
      + `Gli incarichi pronti partono entro il limite di concorrenza; gli altri attendono dipendenze o aree libere. Parlagli con team_say, leggi cosa rispondono con `
      + `team_inbox, e quando serve raccogli i risultati con team_report. Non aspettarli fermo: `
      + `se non hai altro da fare usa team_wait.`;
  }

  return chiudi(await lavoro);

  function chiudi(reports: readonly VassalReport[]): string {

  for (const slug of [...saying.keys()]) flushSay(slug);
  if (!input.retainSessions) {
    for (const castle of castles) if(!kingdomLive.hasPendingWork(kingdomId,castle.slug))kingdomLive.release(kingdomId,castle.slug);
  }

  for (const report of reports) {
    updateTeamMember(kingdomId, report.slug, { status: report.ok ? "completed" : "failed", summary: report.summary, error: report.error, artifacts: report.artifacts });
    sink({
      type: "kingdom",
      phase: "message",
      kind: "result",
      from: report.slug,
      to: report.parent?.trim() || "orchestratore",
      text: report.ok
        ? `Risultato: ${squeezeLine(report.summary || "Task completato", 900)}`
        : `Errore: ${squeezeLine(report.error || report.summary || "Task non completato", 900)}`,
      ...(report.workstreamId ? { workstreamId: report.workstreamId } : {}),
      ...(report.taskRefs?.[0] ? { taskRef: report.taskRefs[0] } : {}),
    });
  }
  sink({ type: "kingdom", phase: "end", reports: reports.map(toSummary) });
    return formatKingdomOutcome(reports, harness.config.sessionDir, kingdomId);
  }
}

const EDIT_FRAGMENT_MAX = 8000;

function editPayload(
  tool: string,
  input: Readonly<Record<string, unknown>>,
): { readonly oldString?: string; readonly newString?: string; readonly content?: string; readonly append?: boolean } | undefined {
  const cut = (value: unknown): string => String(value ?? "").slice(0, EDIT_FRAGMENT_MAX);
  if (tool === "edit_file") {
    const fragments = editFragments(input);
    const oldString = cut(fragments.before);
    const newString = cut(fragments.after);
    if (!oldString && !newString) return undefined;
    return { oldString, newString };
  }
  if (tool === "write_file") {
    const content = cut(input["content"]);
    if (!content) return undefined;
    return { content, append: input["append"] === true };
  }
  return undefined;
}

function vassalActivity(event: AgentEvent): { readonly state: "active" | "done" | "error"; readonly label?: string } | null {
  if (event.type === "tool_call") {
    const arg = primaryArg(event.call.input);
    return { state: "active", label: squeezeLine(`${event.call.name}${arg ? `(${arg})` : ""}`, LABEL_MAX) };
  }
  if (event.type === "turn_start") return { state: "active", label: "Pianifica il task" };
  if (event.type === "done") return { state: "done" };
  if (event.type === "error") return { state: "error", label: squeezeLine(event.message, LABEL_MAX) };
  return null;
}

function toSummary(report: VassalReport): KingdomVassalSummary {
  return {
    slug: report.slug,
    ok: report.ok,
    rooms: report.rooms,
    summary: squeezeLine(report.summary, SUMMARY_MAX),
    ...(report.model ? { model: report.model } : {}),
    ...(report.role ? { role: report.role } : {}),
    ...(report.parent ? { parent: report.parent } : {}),
    ...(report.workstreamId ? { workstreamId: report.workstreamId } : {}),
    ...(report.taskRefs?.length ? { taskRefs: [...report.taskRefs] } : {}),
    ...(report.parentTaskRef ? { parentTaskRef: report.parentTaskRef } : {}),
    ...(report.error ? { error: squeezeLine(report.error, LABEL_MAX * 2) } : {}),
    ...(report.branch ? { branch: report.branch } : {}),
    ...(report.merge ? { merged: report.merge.ok } : {}),
  };
}

export function formatKingdomOutcome(
  reports: readonly VassalReport[],
  sessionDir: string,
  kingdomId: string,
): string {
  const lines = reports
    .map((r) => {
      const merge = r.merge
        ? (r.merge.ok ? " · merge ok" : ` · merge fallito (${r.merge.conflict ? "conflitto" : "errore"}, ramo ${r.branch} conservato)`)
        : "";
      return `[${r.slug}] ${r.ok ? "ok" : "fallito"} (${r.rooms} attivita)${r.error ? ` errore: ${r.error}` : ""}${merge}: ${squeezeLine(r.summary, SUMMARY_MAX)}`;
    })
    .join("\n");

  let index = "";
  try {
    const block = RoomMemory.open(sessionDir, kingdomId).indexBlock();
    if (block.trim()) index = `\n\nATTIVITA ARCHIVIATE (recall per il dettaglio):\n${block}`;
  } catch {
  }

  const isolated = reports.some((r) => r.branch);
  const conflicts = collectConflicts(reports);
  const gitNote = isolated
    ? `\n\n[NOTA_GIT]
@stato[rami]: ogni collaboratore in worktree isolato; rami merge-ati nel ramo base
@conflitti[merge]: ${conflicts.length ? `${conflicts.map((r) => r.slug).join(", ")} NON merge-ati (rami conservati, risoluzione manuale)` : "nessuno"}
@azione[consegna]: verifica diff e controlli nel ramo base; push solo se richiesto dall'utente`
    : `\n\n[NOTA_GIT]
@stato[modifiche]: nel working tree, NON committate (i collaboratori non fanno git: working dir condivisa)
@azione[consegna]: verifica diff e controlli; commit e push solo se richiesti dall'utente`;
  const stash = formatConflictList(conflicts);
  return `ESECUZIONE ATTIVITA CONCLUSA · ${reports.length} gruppi\n${lines}${index}${gitNote}${stash ? `\n\n${stash}` : ""}`;
}

function shellCommandOf(tool: string, input: Readonly<Record<string, unknown>>): string {
  if (!/(?:bash|shell|command|powershell|terminal|exec|run_)/i.test(tool)) return "";
  const raw = input["command"] ?? input["script"] ?? input["cmd"];
  if (typeof raw !== "string") return "";
  const text = raw.split(String.fromCharCode(13)).join("").trim();
  if (!text) return "";
  return text.length > SHELL_COMMAND_MAX ? `${text.slice(0, SHELL_COMMAND_MAX - 1)}…` : text;
}

function primaryArg(input: Readonly<Record<string, unknown>>): string {
  const path = input["path"];
  if (typeof path === "string" && path) return path;
  const command = input["command"];
  if (typeof command === "string") return command;
  const query = input["query"] ?? input["pattern"];
  if (typeof query === "string") return query;
  const keys = Object.keys(input);
  if (!keys.length) return "";
  const value = input[keys[0] as string];
  return typeof value === "string" ? value : "";
}

function squeezeLine(value: string, max: number): string {
  const text = value.replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}
