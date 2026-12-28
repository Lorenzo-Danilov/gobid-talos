import { runTurn } from "../core/agent.js";
import { Session } from "../core/session.js";
import { createWorkerInbox } from "./kingdom-live.js";
import { createWorkerSession } from "./worker-session.js";
import { disjointAreas } from "./team-areas.js";
import type { Harness } from "../core/bootstrap.js";
import type { AgentEvent, Provider, SpawnAgentSpec, ToolContext } from "../core/types.js";
import { fileActor, withFileActor, type FileCoordinationContext } from "../core/file-coordination.js";
import { workerStepCap, workerToolScope } from "./worker-tools.js";
import { resolveShell } from "../tools/builtin.js";
import {
  launchGranular, granularConcurrency, formatGranularReport,
  type TaskUnit, type TaskRunner, type GranularLaunchReport,
} from "./granular-launcher.js";


export interface GranularKingdomOptions {
  readonly retainSessions?: boolean | "queued";
  readonly harness: Harness;
  readonly kingdomId: string;
  readonly castleSlug: string;
  readonly units: readonly TaskUnit[];
  readonly signal: AbortSignal;
  readonly confirm: (action: string, detail: string) => Promise<boolean>;
  readonly ask?: ToolContext["ask"];
  readonly fileCoordination?: FileCoordinationContext;
  readonly concurrency?: number;
  readonly onEvent?: (id: string, event: AgentEvent) => void;
  readonly onNotice?: (text: string) => void;
  readonly cwd?: string;
  readonly isolated?: boolean;
  readonly planStoreId?: string;
  readonly markCastle?: string;
  readonly depth?: number;
  readonly maxDepth?: number;
}

const REF_RE = /^t\d{1,2}$/i;

function nestedUnits(specs: readonly SpawnAgentSpec[]): TaskUnit[] {
  const seen = new Set<string>();
  return specs.slice(0, 32).flatMap((spec, index) => {
    const id = String(spec.slug || `expert-${index + 1}`).trim()
      .replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || `expert-${index + 1}`;
    const goal = String(spec.goal || "").trim();
    if (!goal || seen.has(id.toLowerCase())) return [];
    seen.add(id.toLowerCase());
    return [{
      id,
      goal,
      assignment: spec,
      ...(spec.after?.length ? { deps: [...spec.after] } : {}),
    }];
  });
}

function maxTeamDepth(opts: GranularKingdomOptions): number {
  if (Number.isInteger(opts.maxDepth) && Number(opts.maxDepth) > 0) return Math.min(5, Number(opts.maxDepth));
  return configuredTeamDepth(process.env);
}

export function configuredTeamDepth(env: NodeJS.ProcessEnv): number {
  const configured = Number(env["TALOS_KINGDOM_MAX_DEPTH"]);
  return Number.isInteger(configured) && configured > 0 ? Math.min(5, configured) : 3;
}

function nestedTaskFields(slug: string): { workstreamId?: string; taskRefs?: readonly string[]; parentTaskRef?: string } {
  const parts = slug.split("/").filter(Boolean);
  return {
    ...(parts[0] ? { workstreamId: parts[0] } : {}),
    ...(parts[1] ? { taskRefs: [parts[1]], parentTaskRef: parts[1] } : {}),
  };
}

function nestedActivity(slug: string, event: AgentEvent): AgentEvent | null {
  if (event.type === "kingdom") return event;
  if (event.type === "usage") return { ...event, record: { ...event.record, actor: event.record.actor ?? slug } };
  if (event.type === "turn_start") return {
    type: "kingdom", phase: "vassal", slug, state: "active", label: "Pianifica il task", ...nestedTaskFields(slug),
  };
  if (event.type === "tool_call" && event.call.name === "team_say") {
    const rawTo = String(event.call.input["to"] ?? "tutti").trim() || "tutti";
    const parts = slug.split("/").filter(Boolean);
    const parent = parts.slice(0, -1).join("/");
    const knownPrefix = parts.includes(rawTo);
    const to = rawTo === "tutti" || rawTo === "orchestratore" || rawTo.includes("/") || knownPrefix
      ? rawTo
      : (parent ? `${parent}/${rawTo}` : rawTo);
    return {
      type: "kingdom",
      phase: "message",
      from: slug,
      to,
      kind: "message",
      text: String(event.call.input["text"] ?? "").slice(0, 900),
      ...(parts[0] ? { workstreamId: parts[0] } : {}),
      ...(parts[1] ? { taskRef: parts[1] } : {}),
    };
  }
  if (event.type === "tool_call") return { type: "kingdom", phase: "tool", slug,
    callId: event.call.id, tool: event.call.name, args: JSON.stringify(event.call.input).slice(0, 2400),
    state: "start", at: Date.now() };
  if (event.type === "tool_result") return { type: "kingdom", phase: "tool", slug,
    callId: event.result.callId, tool: "", output: event.result.output.slice(0, 12_000),
    state: event.result.isError ? "error" : "ok", at: Date.now() };
  if (event.type === "done") return {
    type: "kingdom", phase: "vassal", slug, state: "done", ...nestedTaskFields(slug),
  };
  if (event.type === "error") return {
    type: "kingdom", phase: "vassal", slug, state: "error", label: event.message, ...nestedTaskFields(slug),
  };
  return null;
}

function markRule(unit: TaskUnit, castle: string | undefined): string {
  if (!castle || !REF_RE.test(unit.id)) return "";
  return `\n@attivita[mia]: ${unit.id} del gruppo ${castle}: marcala con gobidgroup_mark(group="${castle}", task="${unit.id}", status="running") all'apertura e "completed" (o "failed") alla chiusura`;
}

function unitSteer(unit: TaskUnit, peers: readonly string[], castle?: string): string {
  const others = peers.filter((p) => p !== unit.id);
  return `[UNITA' ${unit.id}]
INDICE
1 = ruolo
2 = dipendenze
3 = confine

DEFINIZIONI
@ruolo[unita]: id=${unit.id}, granularita=fine, peer=[${others.join(", ") || "nessuno"}]
@dipendenze[done]: ${(unit.deps ?? []).join(", ") || "nessuna (gia' soddisfatte: parti subito)"}
@confine[regola]: esegui SOLO questa unita', NON scomporla ulteriormente, NON toccare il lavoro delle altre unita'${markRule(unit, castle)}

RELAZIONI
@R1: @ruolo[unita] -> @confine[regola]  [ una sola unita', niente sovrapposizioni ]

OUTPUT: esegui l'unita' e basta; le dipendenze sono gia' completate.

OBIETTIVO_UNITA'
`;
}

export function makeAgentUnitRunner(opts: GranularKingdomOptions): TaskRunner {
  const { harness, kingdomId, castleSlug, confirm, cwd, isolated } = opts;
  const peers = opts.units.map((u) => u.id);
  const depth = opts.depth ?? 2;
  const maxDepth = maxTeamDepth(opts);
  return async (unit, ctx) => {
    const workerPool = Array.isArray(harness.config.workerModelPool)
      ? harness.config.workerModelPool : undefined;
    const unitIndex = Math.max(0, opts.units.findIndex((item) => item.id === unit.id));
    const selected = unit.assignment?.model || (workerPool && workerPool.length
      ? workerPool[unitIndex % workerPool.length]!
      : harness.config.model);
    if (workerPool && (!workerPool.length || !workerPool.includes(selected))) {
      throw new Error(`modello collaboratore non autorizzato: ${selected}`);
    }
    const resolved = harness.providers.resolve(selected);
    if (!resolved) throw new Error("modello non configurato");
    const storageSlug = `${castleSlug}-${unit.id}`.replace(/[^a-zA-Z0-9_.-]+/g, "-");
    const session = Session.create(harness.config.sessionDir, `${kingdomId}-${storageSlug}`);
    const planCastle = unit.assignment?.castle ?? (opts.markCastle && REF_RE.test(unit.id) ? opts.markCastle : undefined);
    const planTasks = unit.assignment?.tasks ?? (planCastle ? [unit.id] : undefined);
    const workerTools = harness.tools.scoped(workerToolScope(unit.assignment?.tools));
    for (const name of ["team_say", "team_inbox", "team_wait", "team_report", "gobidgroup_status"]) workerTools.promote(name);
    const runConfig = {
      ...harness.config,
      model: resolved.modelId,
      roomStoreId: kingdomId,
      roomNamespace: storageSlug,
      ...(opts.planStoreId ? { planStoreId: opts.planStoreId } : {}),
      planCastle, planTasks,
      ...(unit.assignment?.effort && ["low", "medium", "high", "max"].includes(unit.assignment.effort)
        ? { effort: unit.assignment.effort as "low" | "medium" | "high" | "max" } : {}),
      ...(cwd ? { cwd } : {}),
    };
    const self = `${castleSlug}/${unit.id}`;
    let controller = new AbortController();
    const signal = controller.signal;
    const spawnKingdom = depth < maxDepth ? async (specs: readonly SpawnAgentSpec[]): Promise<string> => {
      const units = nestedUnits(specs);
      if (!units.length) return "team non avviato: nessun task valido";
      for (const child of units) {
        const slug = `${self}/${child.id}`;
        const route = slug.split("/").filter(Boolean);
        ctx.emit({
          type: "kingdom",
          phase: "vassal",
          slug,
          parent: self,
          role: "collaboratore",
          goal: child.goal,
          state: "start",
          ...(route[0] ? { workstreamId: route[0] } : {}),
          ...(route[1] ? { taskRefs: [route[1]], parentTaskRef: route[1] } : {}),
        });
        ctx.emit({
          type: "kingdom",
          phase: "message",
          kind: "assignment",
          from: self,
          to: slug,
          text: `Task assegnato: ${child.goal.slice(0, 900)}`,
          ...(route[0] ? { workstreamId: route[0] } : {}),
          ...(route[1] ? { taskRef: route[1] } : {}),
        });
      }
      const textBuffers = new Map<string, string>();
      const flushText = (slug: string): void => {
        const text = textBuffers.get(slug)?.trim();
        textBuffers.delete(slug);
        if (text) ctx.emit({ type: "kingdom", phase: "say", slug, text: text.slice(0, 12_000), at: Date.now() });
      };
      const report = await launchGranularKingdom({
        ...opts,
        signal: controller.signal,
        harness: { ...harness, config: runConfig, tools: workerTools },
        castleSlug: self,
        units,
        depth: depth + 1,
        maxDepth,
        markCastle: undefined,
        onEvent: (id, event) => {
          const slug = `${self}/${id}`;
          if (event.type !== "kingdom" && event.type !== "usage") opts.onEvent?.(`${unit.id}/${id}`, event);
          if (event.type === "text") {
            const text = (textBuffers.get(slug) ?? "") + event.delta;
            textBuffers.set(slug, text);
            if (text.length >= 480) flushText(slug);
            return;
          }
          if (event.type === "tool_call" || event.type === "turn_end" || event.type === "done" || event.type === "error"
            || (event.type === "kingdom" && event.phase === "session" && event.state === "despawned")) flushText(slug);
          const mapped = nestedActivity(slug, event);
          if (mapped) ctx.emit(mapped);
        },
        onNotice: (text) => ctx.emit({ type: "kingdom", phase: "notice", text: `[${self}] ${text}` }),
      });
      return formatGranularReport(report);
    } : undefined;
    const binding = createWorkerInbox();
    const inbox = binding.inbox;
    const deps = {
      provider: resolved.provider as Provider,
      tools: workerTools,
      session,
      config: runConfig,
      env: harness.env,
      maxTurns: workerStepCap(harness.env),
      defaultShell: resolveShell("true").shell,
      ...(harness.filePolicy ? { filePolicy: harness.filePolicy } : {}),
      ...(harness.editor && !isolated ? { editor: harness.editor } : {}),
      confirm,
      ask: opts.ask,
      host: harness.host?.workerGuard,
      inbox,
      ...(opts.fileCoordination ? {
        fileCoordination: withFileActor(
          opts.fileCoordination,
          fileActor(`${opts.fileCoordination.actor.id}:${self}`, self, "subagent"),
        ),
      } : {}),
      ...(spawnKingdom ? { spawnKingdom } : {}),
      kingdom: { id: kingdomId, self, isolated: Boolean(isolated), peers: [castleSlug, ...peers.map((peer) => `${castleSlug}/${peer}`)] },
    };
    let summary = "";
    let runError = "";
    let completed = false;
    const sink = (event: AgentEvent): void => {
      if (event.type === "text") summary += event.delta;
      if (event.type === "error") runError = event.message;
      if (event.type === "done") completed = true;
      ctx.emit(event);
    };
    const input = unitSteer(unit, peers, opts.markCastle)
      + (planCastle ? `\nPIANO_ASSEGNATO: ${planCastle}; task: ${(planTasks ?? []).join(", ")}. Consulta gobidgroup_status e aggiorna solo queste attivita.\n` : "")
      + (unit.assignment?.area?.length ? `\nAREA_ASSEGNATA: ${unit.assignment.area.join(", ")}\n` : "")
      + (unit.assignment?.instructions ? `\nISTRUZIONI_AGGIUNTIVE\n${unit.assignment.instructions}\n` : "")
      + (ctx.prerequisites?.length ? "\nPREREQUISITI_COMPLETATI (risultati da verificare)\n"
        + ctx.prerequisites.map((result) => `[${result.id}] ${result.summary}`).join("\n").slice(0, 6000) + "\n" : "") + unit.goal;
    const worker = createWorkerSession({ kingdomId, slug: self, sessionId: session.id, goal: unit.goal,
      parentSignal: ctx.signal, controller, binding, deps, sink, retain: !isolated ? opts.retainSessions ?? false : false,
      onController: next => { controller = next; } });
    try {
      sink({ type: "kingdom", phase: "session", kingdomId, sessionId: session.id,
        slug: self, state: "spawned", goal: unit.goal, at: Date.now() });
      await runTurn(deps, input, sink, signal);
      if (signal.aborted) throw new Error("interrotta");
      if (runError || !completed) throw new Error(runError || "unita' terminata senza completamento verificato");
      return { summary: summary.trim() };
    } finally {
      worker.finish();
    }
  };
}

export async function launchGranularKingdom(opts: GranularKingdomOptions): Promise<GranularLaunchReport> {
  const runner = makeAgentUnitRunner(opts);
  return launchGranular({
    units: opts.units,
    runner,
    signal: opts.signal,
    concurrency: opts.concurrency ?? granularConcurrency(process.env),
    compatible: (left, right) => disjointAreas([
      { slug: left.id, area: left.assignment?.area }, { slug: right.id, area: right.assignment?.area },
    ], opts.cwd ?? opts.harness.config.cwd).disjoint,
    ...(opts.onEvent ? { onEvent: opts.onEvent } : {}),
    ...(opts.onNotice ? { onNotice: opts.onNotice } : {}),
  });
}
