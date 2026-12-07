import type { ContextCandidate } from "./context-candidate.js";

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
    subject: oneLine(c.subject, 100),
    summary: oneLine(c.summary, 180),
    confidence: c.trust,
    supersededBy: c.supersededBy,
    body: oneLine(c.body, 500),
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

function oneLine(value: string, max: number): string {
  const s = (value ?? "").replace(/\s+/g, " ").trim().replace(/"/g, "'");
  return s.length > max ? s.slice(0, max - 1).trimEnd() + "…" : s;
}
