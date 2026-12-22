import type { Message, SpawnAgentSpec } from "./types.js";
import { RoomMemory } from "../gobidgroup/room-memory.js";
import { DecisionStore, promoteDecisions, decisionToRoomRecord } from "../gobidgroup/decision-promotion.js";
import { ContractStore, promoteContractChanges, contractToRoomRecord } from "../gobidgroup/contract-memory.js";
import { GobidGroupPlanStore } from "../gobidgroup/plan-store.js";
import { effectiveToolName } from "./effort.js";
import type { AgentDeps } from "./agent.js";

export function promoteRoomDecisions(
  deps: AgentDeps,
  storeId: string,
  messages: readonly Message[],
  mem: RoomMemory | null,
  now: number,
): void {
  const { config } = deps;
  try {
    const store = DecisionStore.open(config.sessionDir, storeId);
    const ns = config.roomNamespace;
    const task = runningTaskRef(deps);
    const events = promoteDecisions(messages, { task, ns, now, startNum: store.nextNum(ns) });
    if (!events.length) return;
    const written = store.appendAll(events);
    if (mem) for (const ev of written) mem.append(decisionToRoomRecord(ev));
  } catch {
  }
}

export function promoteRoomContracts(
  deps: AgentDeps,
  storeId: string,
  messages: readonly Message[],
  mem: RoomMemory | null,
  now: number,
): void {
  const { config } = deps;
  try {
    const store = ContractStore.open(config.sessionDir, storeId);
    const ns = config.roomNamespace;
    const task = runningTaskRef(deps);
    const events = promoteContractChanges(messages, { task, ns, now, startNum: store.nextNum(ns) });
    if (!events.length) return;
    const written = store.appendAll(events);
    if (mem) for (const ev of written) mem.append(contractToRoomRecord(ev));
  } catch {
  }
}

export const MAX_COMPACTION_ANCHORS = 8;
export const PLAN_COMPLETION_TOOLS = new Set(["gobidgroup_plan", "gobidgroup_addtasks", "gobidgroup_mark"]);
const STRICT_PLAN_CONTINUATION_RE = /\b(continu\w*|riprend\w*|prosegu\w*|vai\s+avanti)\b/i;

export function isStrictPlanContinuationRequest(userText: string): boolean {
  return STRICT_PLAN_CONTINUATION_RE.test(userText ?? "");
}

interface UnresolvedPlanTask {
  readonly ref: string;
  readonly title: string;
  readonly status: "pending" | "running" | "failed";
}

export function unresolvedPlanTasks(deps: AgentDeps): readonly UnresolvedPlanTask[] {
  try {
    const scope = deps.config.planStoreId ?? deps.config.roomStoreId ?? deps.session.id;
    const castles = GobidGroupPlanStore.open(deps.config.sessionDir, scope).castles();
    const ownedCastle = deps.config.planCastle ?? deps.kingdom?.self?.trim() ?? "";
    const visible = ownedCastle ? castles.filter((castle) => castle.slug === ownedCastle) : castles;
    return visible.flatMap((castle) => castle.tasks
      .filter((task) => task.status !== "completed" && task.status !== "suspended" && (!deps.config.planTasks?.length || deps.config.planTasks.includes(task.id)))
      .map((task) => ({
        ref: `${castle.slug}/${task.id}`,
        title: task.title,
        status: task.status as UnresolvedPlanTask["status"],
      })));
  } catch {
    return [];
  }
}

export function openContractSymbols(deps: AgentDeps, limit = 4): readonly string[] {
  try {
    const store = ContractStore.open(deps.config.sessionDir, deps.config.roomStoreId ?? deps.session.id);
    return store
      .all()
      .slice(-limit)
      .map((event) => event.symbol)
      .filter(Boolean);
  } catch {
    return [];
  }
}

function runningTaskRef(deps: AgentDeps): string | null {
  try {
    const id = deps.config.planStoreId ?? deps.config.roomStoreId ?? deps.session.id;
    const plan = GobidGroupPlanStore.open(deps.config.sessionDir, id, { strict: true });
    const owned = deps.config.planCastle ?? deps.kingdom?.self?.trim();
    const active = plan.castles().filter((castle) => !owned || castle.slug === owned)
      .flatMap((castle) => castle.tasks.filter((task) => task.status === "running"
        && (!deps.config.planTasks?.length || deps.config.planTasks.includes(task.id)))
        .map((task) => `${castle.slug}/${task.id}`));
    return active.length === 1 ? active[0]! : null;
  } catch {
    return null;
  }
}

export function archivedIdOf(input: Record<string, unknown>): string {
  const raw = String(input["id"] ?? "").trim();
  return /^tr\d+$/.test(raw) ? raw : "";
}

const EVIDENCE_TOOLS = new Set(["write_file", "edit_file", "bash", "bash_output"]);

export function recordGroundedTaskEvidence(
  deps: AgentDeps,
  calledName: string,
  calledInput: Record<string, unknown>,
  output: string,
): void {
  if (calledName === "execute") return;
  const producer = effectiveToolName(calledName, calledInput);
  if (!EVIDENCE_TOOLS.has(producer)) return;
  if (/\b(?:errore|error|rifiutat|bloccato|interrotto|timeout|uscita\s+[1-9]\d*)\b/i.test(output)) return;
  if (producer === "bash" && /\bcomando in background\b/i.test(output)) return;
  const rawArgs = calledName === "tool_invoke" ? invokedToolArgs(calledInput) : calledInput;
  if (producer === "bash_output") {
    const id = String(rawArgs["id"] ?? "").trim();
    const header = output.split("\n", 1)[0] ?? "";
    if (!id || rawArgs["kill"] === true || !header.startsWith(`${id} [done `) || !/\buscita 0\]/.test(header)) return;
  }
  const ref = runningTaskRef(deps);
  if (!ref) return;
  const split = ref.lastIndexOf("/");
  if (split <= 0 || split >= ref.length - 1) return;
  const subject = producer === "bash" || producer === "bash_output"
    ? String(rawArgs[producer === "bash" ? "command" : "id"] ?? "comando")
    : String(rawArgs["path"] ?? rawArgs["file"] ?? "file");
  const observed = output.replace(/\s+/g, " ").trim().slice(0, 280) || "ok (nessun output)";
  const proof = `tool=${producer}; target=${subject.slice(0, 240)}; result=${observed}`;
  try {
    const id = deps.config.planStoreId ?? deps.config.roomStoreId ?? deps.session.id;
    GobidGroupPlanStore.open(deps.config.sessionDir, id, { strict: true }).addEvidence(ref.slice(0, split), ref.slice(split + 1), proof);
  } catch {
  }
}

function invokedToolArgs(input: Record<string, unknown>): Record<string, unknown> {
  const raw = input["args"] ?? input["arguments"] ?? input["parameters"] ?? input["params"] ?? input["input"];
  if (raw && typeof raw === "object" && !Array.isArray(raw)) return raw as Record<string, unknown>;
  if (typeof raw === "string") {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
    } catch { }
  }
  const { name: _name, ...flat } = input;
  return flat;
}

export function maxCompletionRepairs(env: NodeJS.ProcessEnv): number {
  const raw = env["TALOS_MAX_COMPLETION_REPAIRS"];
  if (raw === undefined || raw === "") return 2;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.min(8, Math.trunc(n)) : 2;
}

export function plannedCollaboratorSpecs(deps: AgentDeps): readonly SpawnAgentSpec[] {
  try {
    const scope = deps.config.planStoreId ?? deps.config.roomStoreId ?? deps.session.id;
    const castles = GobidGroupPlanStore.open(deps.config.sessionDir, scope).castles();
    if (castles.length < 2) return [];
    const parent = deps.kingdom?.self || "orchestratore";
    return castles.map((castle) => ({
      slug: castle.slug,
      goal: castle.title || `Esegui le attivita pianificate del workstream ${castle.slug}`,
      castle: castle.slug,
      ...(castle.after ? { after: [castle.after] } : {}),
      role: "collaboratore",
      parent,
    }));
  } catch {
    return [];
  }
}
