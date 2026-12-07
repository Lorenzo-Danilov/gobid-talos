import {
  estimateCandidateTokens,
  confidenceWeight,
  type ContextCandidate,
  type ContextConfidence,
  type ContextKind,
  type ContextStatus,
} from "./context-candidate.js";
import type { MemoryDomain } from "./memory-store.js";

export type ExpansionLevel = 0 | 1 | 2 | 3 | 4;

export const EXPANSION_LEVELS: readonly ExpansionLevel[] = [0, 1, 2, 3, 4];

export const EXPANSION_LABEL: Readonly<Record<ExpansionLevel, string>> = {
  0: "handle",
  1: "summary",
  2: "summary+reason",
  3: "evidence",
  4: "body",
};

export interface CapsuleHeader {
  readonly id: string;
  readonly domain: MemoryDomain;
  readonly type: ContextKind;
  readonly status: ContextStatus;
  readonly confidence: ContextConfidence;
}

export interface CapsuleMetrics {
  readonly tokenCost: number;
  readonly utility: number;
  readonly freshness: number;
}

export interface CapsuleRecall {
  readonly domains: readonly MemoryDomain[];
  readonly query?: string;
  readonly id?: string;
}

export interface CapsuleLineage {
  readonly supersedes?: readonly string[];
  readonly supersededBy?: string | null;
  readonly derivedFrom?: readonly string[];
  readonly createdAt: number;
}

export interface ContextCapsule {
  readonly header: CapsuleHeader;
  readonly summary: string;
  readonly reason: string;
  readonly proof: string;
  readonly body: string;
  readonly terms: readonly string[];
  readonly recall: CapsuleRecall;
  readonly metrics: CapsuleMetrics;
  readonly lineage: CapsuleLineage;
  readonly expansionLevel: ExpansionLevel;
}


function defaultUtility(c: ContextCandidate): number {
  let u = confidenceWeight(c.trust) * 0.6;
  if (c.dependency) u += 0.25;
  if (c.kind === "decision" && c.status === "active") u += 0.15;
  if (c.status !== "active" || c.supersededBy) u *= 0.4;
  return clamp01(u);
}

function defaultFreshness(createdAt: number, now: number): number {
  if (!createdAt) return 0.5;
  const halfLife = 72 * 60 * 60 * 1000;
  const age = Math.max(0, now - createdAt);
  return clamp01(Math.pow(0.5, age / halfLife));
}

function extractReason(body: string, summary: string): string {
  const src = (body || summary || "").replace(/\s+/g, " ").trim();
  if (!src) return "";
  if (/^INDICE\s+\d+\s*=/.test(src)) return "";
  const firstSentence = src.split(/(?<=[.!?])\s/)[0] ?? src;
  return oneLine(firstSentence, 160);
}

export interface CapsuleFromCandidateOptions {
  readonly now?: number;
  readonly utility?: number;
  readonly recallQuery?: string;
  readonly expansionLevel?: ExpansionLevel;
}

export function capsuleFromCandidate(
  c: ContextCandidate,
  opts: CapsuleFromCandidateOptions = {},
): ContextCapsule {
  const now = opts.now ?? 0;
  const tokenCost = estimateCandidateTokens(c, "body");
  const utility = typeof opts.utility === "number" ? clamp01(opts.utility) : defaultUtility(c);
  const freshness = defaultFreshness(c.createdAt, now || c.createdAt);
  const reason = extractReason(c.body, c.summary);
  return {
    header: {
      id: c.id,
      domain: c.domain,
      type: c.kind,
      status: c.status,
      confidence: c.trust,
    },
    summary: oneLine(c.summary, 180),
    reason,
    proof: c.kind === "decision" || c.kind === "asset" ? oneLine(c.body || c.summary, 400) : "",
    body: c.body,
    terms: c.terms,
    recall: {
      domains: [c.domain],
      ...(opts.recallQuery ? { query: opts.recallQuery } : c.terms.length ? { query: c.terms.slice(0, 4).join(" ") } : {}),
      id: c.id,
    },
    metrics: { tokenCost, utility, freshness },
    lineage: {
      ...(c.supersededBy ? { supersededBy: c.supersededBy } : { supersededBy: null }),
      createdAt: c.createdAt,
    },
    expansionLevel: opts.expansionLevel ?? 1,
  };
}

export function capsulesFromCandidates(
  candidates: readonly ContextCandidate[],
  opts: CapsuleFromCandidateOptions = {},
): readonly ContextCapsule[] {
  return candidates.map((c) => capsuleFromCandidate(c, opts));
}

export function withExpansion(capsule: ContextCapsule, level: ExpansionLevel): ContextCapsule {
  if (capsule.expansionLevel === level) return capsule;
  return { ...capsule, expansionLevel: level };
}

export function confidenceWeightOf(confidence: ContextConfidence): number {
  return confidenceWeight(confidence);
}

export function isStale(capsule: ContextCapsule): boolean {
  return (
    capsule.header.status !== "active" ||
    Boolean(capsule.lineage.supersededBy)
  );
}

function oneLine(value: string, max: number): string {
  const s = (value ?? "").replace(/\s+/g, " ").trim().replace(/"/g, "'");
  return s.length > max ? s.slice(0, max - 1).trimEnd() + "\u2026" : s;
}

function clamp01(v: number): number {
  if (Number.isNaN(v)) return 0;
  if (v < 0) return 0;
  if (v > 1) return 1;
  return v;
}
