import type { ContextCandidate } from "./context-candidate.js";
import { quotedLine } from "../core/text.js";

export interface EvidenceSlot {
  readonly id: string;
  readonly domain: string;
  readonly type: string;
  readonly subject: string;
  readonly summary: string;
  readonly confidence: string;
  readonly supersededBy: string | null;
  readonly body: string;
}

export function toEvidenceSlot(c: ContextCandidate): EvidenceSlot {
  return {
    id: c.id,
    domain: String(c.domain),
    type: c.kind,
    subject: quotedLine(c.subject, 100),
    summary: quotedLine(c.summary, 180),
    confidence: c.trust,
    supersededBy: c.supersededBy,
    body: quotedLine(c.body, 500),
  };
}

export function renderEvidenceSlot(slot: EvidenceSlot): string {
  return [
    `[EVIDENCE:${slot.id}]`,
    `domain=${slot.domain}`,
    `type=${slot.type}`,
    `subject=${slot.subject}`,
    `summary="${slot.summary}"`,
    `confidence=${slot.confidence}`,
    `supersededBy=${slot.supersededBy ?? "null"}`,
    slot.body ? `body="${slot.body}"` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

export function renderEvidenceSlots(candidates: readonly ContextCandidate[]): string {
  if (!candidates.length) return "";
  return candidates.map((c) => renderEvidenceSlot(toEvidenceSlot(c))).join("\n\n");
}

