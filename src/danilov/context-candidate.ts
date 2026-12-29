import type { MemoryDomain, MemoryEvent } from "./memory-store.js";


export type ContextKind =
  | "room"
  | "decision"
  | "note"
  | "asset"
  | "kingdom"
  | "task"
  | "event"
  | "file";

export type ContextStatus = "active" | "superseded" | "archived";

export type ContextConfidence = "low" | "medium" | "high";

export interface ContextCandidate {
  readonly id: string;
  readonly kind: ContextKind;
  readonly domain: MemoryDomain;
  readonly subject: string;
  readonly summary: string;
  readonly body: string;
  readonly terms: readonly string[];
  readonly links: readonly string[];
  readonly createdAt: number;
  readonly trust: ContextConfidence;
  readonly status: ContextStatus;
  readonly supersededBy: string | null;
  readonly dependency: boolean;
  readonly scopeId: string | null;
}

export type ContextCandidateInput = Partial<ContextCandidate> &
  Pick<ContextCandidate, "id" | "kind">;


export interface ContextScoreFactors {
  readonly relevance: number;
  readonly dependency: number;
  readonly trust: number;
  readonly freshness: number;
  readonly novelty: number;
  readonly conflictRisk: number;
  readonly tokenCost: number;
}

export type ContextTier = "high" | "mid" | "low";

export interface ContextScore {
  readonly candidate: ContextCandidate;
  readonly score: number;
  readonly factors: ContextScoreFactors;
  readonly tier: ContextTier;
}


export function normalizeCandidate(input: ContextCandidateInput): ContextCandidate {
  return {
    id: input.id,
    kind: input.kind,
    domain: input.domain ?? "system",
    subject: (input.subject ?? "").trim(),
    summary: (input.summary ?? "").trim(),
    body: (input.body ?? "").trim(),
    terms: dedupeTerms(input.terms ?? []),
    links: dedupeValues(input.links ?? []),
    createdAt: typeof input.createdAt === "number" ? input.createdAt : 0,
    trust: input.trust ?? "medium",
    status: input.status ?? "active",
    supersededBy: input.supersededBy ?? null,
    dependency: input.dependency ?? false,
    scopeId: input.scopeId ?? null,
  };
}

export function kindFromEvent(event: Pick<MemoryEvent, "domain" | "type">): ContextKind {
  switch (event.domain) {
    case "decisions":
      return "decision";
    case "notes":
      return "note";
    case "assets":
      return "asset";
    case "kingdom":
      return "kingdom";
    case "plan":
      return "task";
    case "rooms":
      return "room";
    case "files":
      return "file";
    case "code":
      return "file";
    default:
      return "event";
  }
}

function trustForDomain(domain: MemoryDomain): ContextConfidence {
  if (domain === "decisions" || domain === "plan" || domain === "system") return "high";
  if (domain === "kingdom" || domain === "files") return "low";
  return "medium";
}

function supersessionFromEvent(event: Pick<MemoryEvent, "payload">): {
  status: ContextStatus;
  supersededBy: string | null;
} {
  const payload = event.payload ?? {};
  const rawStatus = typeof payload["status"] === "string" ? (payload["status"] as string) : "active";
  const status: ContextStatus =
    rawStatus === "superseded" || rawStatus === "archived" ? rawStatus : "active";
  const supersededBy =
    typeof payload["supersededBy"] === "string" ? (payload["supersededBy"] as string) : null;
  return { status, supersededBy };
}

export function candidateFromEvent(
  event: MemoryEvent,
  opts: { readonly scopeId?: string; readonly dependency?: boolean } = {},
): ContextCandidate {
  const { status, supersededBy } = supersessionFromEvent(event);
  const confidence =
    typeof event.payload?.["confidence"] === "string"
      ? (event.payload["confidence"] as ContextConfidence)
      : trustForDomain(event.domain);
  return normalizeCandidate({
    id: event.id,
    kind: kindFromEvent(event),
    domain: event.domain,
    subject: event.subject,
    summary: event.summary,
    body: event.body,
    terms: event.terms,
    links: event.links.map((link) => link.target),
    createdAt: event.createdAt,
    trust: confidence,
    status,
    supersededBy,
    dependency: opts.dependency ?? isHotCodeDependency(event),
    ...(opts.scopeId ? { scopeId: opts.scopeId } : {}),
  });
}

export function isCodeIndexNoise(event: Pick<MemoryEvent, "domain" | "type" | "payload" | "body">): boolean {
  if (event.domain !== "code") return false;
  if (event.type === "code.import.added") return true;
  const inTestFile = /(?:^|\/)(?:tests?|__tests__)\/|\.(?:test|spec)\.[cm]?[jt]sx?$/.test(String(event.payload?.["file"] ?? ""));
  if (event.type === "code.contract.changed" || event.type === "code.api.changed") return inTestFile;
  if (event.type !== "code.symbol.changed") return false;
  if (inTestFile) return true;
  const exported = event.payload?.["exported"];
  return typeof exported === "boolean" ? !exported : !/\bexported=true\b/.test(event.body ?? "");
}

export function withoutCodeIndexNoise<T extends Pick<MemoryEvent, "domain" | "type" | "payload" | "body" | "summary">>(events: readonly T[]): readonly T[] {
  const last = new Map<string, number>();
  const contracts = new Set<unknown>();
  const lastChange = new Map<unknown, unknown>();
  events.forEach((event, index) => {
    if (event.domain !== "code") return;
    last.set(`${event.type}|${event.summary}`, index);
    const symbol = event.payload?.["symbol"];
    if (!symbol) return;
    if (event.type === "code.contract.changed") { contracts.add(symbol); lastChange.set(symbol, "contract"); }
    else if (event.type === "code.symbol.changed") lastChange.set(symbol, event.payload?.["change"]);
  });
  const removed = (event: T): boolean => lastChange.get(event.payload?.["symbol"]) === "removed";
  return events.filter((event, index) => !isCodeIndexNoise(event)
    && !(event.type === "code.contract.changed" && removed(event))
    && !(event.type === "code.symbol.changed" && contracts.has(event.payload?.["symbol"]) && !removed(event))
    && (event.domain !== "code" || last.get(`${event.type}|${event.summary}`) === index));
}

function isHotCodeDependency(event: Pick<MemoryEvent, "domain" | "type">): boolean {
  return event.domain === "code" && (
    event.type === "code.test.failed" ||
    event.type === "code.contract.changed" ||
    event.type === "code.api.changed"
  );
}

export function estimateCandidateTokens(candidate: ContextCandidate, form: "body" | "handle"): number {
  const text =
    form === "body"
      ? `${candidate.id} ${candidate.subject} ${candidate.summary} ${candidate.body}`
      : `${candidate.id} ${candidate.subject} ${candidate.summary}`;
  return Math.max(1, Math.ceil(text.length / 4));
}

export function confidenceWeight(confidence: ContextConfidence): number {
  if (confidence === "high") return 1;
  if (confidence === "medium") return 0.6;
  return 0.3;
}

function dedupeTerms(terms: readonly string[]): readonly string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of terms) {
    const t = raw.trim().toLowerCase();
    if (!t || seen.has(t)) continue;
    seen.add(t);
    out.push(t);
  }
  return out;
}

function dedupeValues(values: readonly string[]): readonly string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    const value = raw.trim();
    if (!value || seen.has(value)) continue;
    seen.add(value);
    out.push(value);
  }
  return out;
}
