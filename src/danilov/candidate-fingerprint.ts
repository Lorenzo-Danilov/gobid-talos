import type { ContextCandidate } from "./context-candidate.js";

export function idLikeWords(text: string): string[] {
  return [...new Set(text.match(/[A-Za-z][\w-]*(?:\/[\w.#-]+)+|\b[A-Za-z]{1,3}\d+\b/g) ?? [])];
}

export function fingerprint(candidate: ContextCandidate): string {
  const text = [candidate.id, candidate.kind, candidate.domain, candidate.subject, candidate.summary, candidate.body,
    candidate.terms.join("\u0001"), candidate.links.join("\u0001"), candidate.createdAt, candidate.trust, candidate.status,
    candidate.supersededBy ?? "", candidate.dependency ? 1 : 0, candidate.scopeId ?? ""].join("\u0000");
  let a = 0x811c9dc5, b = 0x01000193 ^ text.length;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    a = Math.imul(a ^ ch, 0x01000193);
    b = Math.imul(b ^ ch, 0x5bd1e995);
  }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36) + text.length.toString(36);
}
