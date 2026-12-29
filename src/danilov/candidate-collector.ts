import { filesOf } from "./room-graph.js";
import {
  candidateFromEvent,
  withoutCodeIndexNoise,
  normalizeCandidate,
  type ContextCandidate,
} from "./context-candidate.js";
import { listMemoryScopes } from "./memory-store.js";
import type { RoomRecord } from "./room-memory.js";
import type { CastlePlan } from "./plan-store.js";
import type { Vision } from "./vision.js";
import type { DecisionEvent } from "./decision-promotion.js";
import { listContextMemoryScopes } from "./context-fabric.js";
import { ContextStoreReader } from "./context-store-reader.js";

export interface CollectInput {
  readonly sessionDir: string;
  readonly scopeId: string;
  readonly planScopeId?: string;
  readonly limit?: number;
  readonly projectScopeLimit?: number;
  readonly projectKey?: string;
  readonly projectScopes?: readonly string[];
}

const DEFAULT_CANDIDATE_LIMIT = Number.POSITIVE_INFINITY;

export function collectCandidates(input: CollectInput, reader = new ContextStoreReader(input.sessionDir)): readonly ContextCandidate[] {
  const limit = input.limit && input.limit > 0 ? input.limit : DEFAULT_CANDIDATE_LIMIT;
  const out = new Map<string, ContextCandidate>();
  const add = (c: ContextCandidate): void => {
    if (!out.has(c.id)) out.set(c.id, c);
  };

  const localPlan = reader.plan(input.scopeId);
  for (const e of withoutCodeIndexNoise(reader.events(input.scopeId))) {
    add(candidateFromEvent(e, { scopeId: input.scopeId }));
  }

  for (const decision of reader.decisions(input.scopeId)) {
    add(candidateFromDecision(decision, input.scopeId));
  }

  for (const r of reader.rooms(input.scopeId)) {
    add(candidateFromRoom(r, input.scopeId));
  }

  const plan = !input.planScopeId || input.planScopeId === input.scopeId
    ? localPlan : reader.plan(input.planScopeId);
  for (const c of plan ?? []) {
    for (const cand of candidatesFromCastle(c, input.planScopeId ?? input.scopeId)) add(cand);
  }

  for (const v of reader.visions(input.scopeId)) {
    add(candidateFromVision(v, input.scopeId));
  }

  const projectScopeLimit = input.projectScopeLimit && input.projectScopeLimit > 0 ? input.projectScopeLimit : 6;
  const allowedScopes = !input.projectScopes && input.projectKey
    ? new Set(listContextMemoryScopes(input.sessionDir, input.projectKey))
    : null;
  const projectScopes = input.projectScopes ?? listMemoryScopes(input.sessionDir, {
    excludeScope: input.scopeId,
    limit: allowedScopes ? 10_000 : projectScopeLimit,
  }).filter((scope) => !allowedScopes || allowedScopes.has(scope)).slice(0, projectScopeLimit);
  for (const scope of projectScopes) {
    const scopePlan = reader.plan(scope);
    for (const e of withoutCodeIndexNoise(reader.events(scope)).slice(input.projectScopes ? 0 : -12)) {
      add(qualifyCrossScope(candidateFromEvent(e, { scopeId: scope }), scope));
    }
    for (const decision of reader.decisions(scope).slice(input.projectScopes ? 0 : -6)) {
      add(qualifyCrossScope(candidateFromDecision(decision, scope), scope));
    }
    if (scope !== input.planScopeId) for (const castle of scopePlan ?? []) {
      for (const candidate of candidatesFromCastle(castle, scope)) add(qualifyCrossScope(candidate, scope));
    }
    if (input.projectScopes) {
      for (const room of reader.rooms(scope)) {
        add(qualifyCrossScope(candidateFromRoom(room, scope), scope));
      }
      for (const vision of reader.visions(scope)) {
        add(qualifyCrossScope(candidateFromVision(vision, scope), scope));
      }
    }
  }

  return capCandidates([...out.values()], limit);
}


export function candidateFromRoom(r: RoomRecord, scopeId: string): ContextCandidate {
  return normalizeCandidate({
    id: r.room,
    kind: "room",
    domain: "rooms",
    subject: r.title,
    summary: r.title,
    body: r.body,
    terms: r.terms,
    links: filesOf(r),
    createdAt: r.createdAt,
    trust: r.level > 0 ? "high" : "medium",
    dependency: r.level > 0,
    scopeId,
  });
}

export function candidatesFromCastle(castle: CastlePlan, scopeId: string): readonly ContextCandidate[] {
  const after = castle.after?.trim();
  const dependency = after ? [normalizeCandidate({
    id: `${castle.slug}/@after`, kind: "note", domain: "plan",
    subject: castle.slug, summary: `@after[${castle.slug}]: ${after}`,
    body: `Dipendenza corrente: ${castle.slug} dopo ${after}`,
    terms: tokensOf(`${castle.slug} ${after} after dipendenza`),
    links: [after], trust: "high", dependency: true, scopeId,
  })] : [];
  return [...dependency, ...castle.tasks.map((t) =>
    normalizeCandidate({
      id: `${castle.slug}/${t.id}`,
      kind: "task",
      domain: "plan",
      subject: `${castle.title} :: ${t.title}`,
      summary: `[${t.status}] ${t.title}`,
      body: [t.title, ...(t.evidence ?? [])].join(" | "),
      terms: tokensOf(`${castle.title} ${t.title} ${t.status} ${(t.evidence ?? []).join(" ")}`),
      links: [castle.slug],
      trust: "high",
      dependency: t.status !== "completed",
      scopeId,
    }),
  )];
}

export function candidateFromVision(v: Vision, scopeId: string): ContextCandidate {
  const features = Array.isArray(v.features) ? v.features.map((f) => featureLabel(f)).filter(Boolean) : [];
  return normalizeCandidate({
    id: `vision/${v.taskId}`,
    kind: "note",
    domain: "vision",
    subject: `vision: ${v.goal ?? ""}`.trim(),
    summary: v.goal ?? "",
    body: [v.goal ?? "", ...features].filter(Boolean).join(" | "),
    terms: tokensOf(`${v.goal ?? ""} ${features.join(" ")}`),
    trust: "high",
    dependency: true,
    scopeId,
  });
}

export function candidateFromDecision(event: DecisionEvent, scopeId: string): ContextCandidate {
  return normalizeCandidate({
    id: event.id,
    kind: "decision",
    domain: "decisions",
    subject: event.subject || event.decision,
    summary: event.summary || event.decision,
    body: [event.decision, event.reason, event.context].filter(Boolean).join(" | "),
    terms: tokensOf(`${event.decision} ${event.reason} ${event.context} ${event.task ?? ""}`),
    links: event.task ? [event.task] : [],
    createdAt: event.createdAt,
    trust: event.source === "user" ? "high" : "medium",
    dependency: true,
    scopeId,
  });
}


function featureLabel(f: unknown): string {
  if (typeof f === "string") return f;
  if (f && typeof f === "object") {
    const o = f as Record<string, unknown>;
    return typeof o["title"] === "string" ? o["title"] : typeof o["text"] === "string" ? (o["text"] as string) : "";
  }
  return "";
}

function tokensOf(s: string): readonly string[] {
  return (s.toLowerCase().match(/[a-z0-9_./-]{2,}/g) ?? []).slice(0, 12);
}

function qualifyCrossScope(candidate: ContextCandidate, scopeId: string): ContextCandidate {
  const prefix = `${scopeId}::`;
  return {
    ...candidate,
    id: `${prefix}${candidate.id}`,
    supersededBy: candidate.supersededBy ? `${prefix}${candidate.supersededBy}` : null,
    links: candidate.links.map((target) => target.startsWith(prefix) ? target : `${prefix}${target}`),
  };
}

function capCandidates(candidates: readonly ContextCandidate[], limit: number): readonly ContextCandidate[] {
  if (candidates.length <= limit) return candidates;
  const activeById = new Set(
    candidates
      .filter((candidate) => candidate.status === "active" && !candidate.supersededBy)
      .map((candidate) => candidate.id),
  );
  const linked = new Set<string>();
  for (const candidate of candidates) {
    if (!activeById.has(candidate.id)) continue;
    for (const target of candidate.links) {
      if (!activeById.has(target)) continue;
      linked.add(candidate.id);
      linked.add(target);
    }
  }
  const ranked = candidates
    .map((candidate, index) => ({
      candidate,
      index,
      priority: activeById.has(candidate.id)
        ? candidate.dependency ? 2 : linked.has(candidate.id) ? 1 : 0
        : 0,
    }))
    .sort((a, b) =>
      b.priority - a.priority ||
      b.candidate.createdAt - a.candidate.createdAt ||
      a.index - b.index)
    .slice(0, limit);
  const keep = new Set(ranked.map(({ candidate }) => candidate.id));
  return candidates.filter((candidate) => keep.has(candidate.id));
}
