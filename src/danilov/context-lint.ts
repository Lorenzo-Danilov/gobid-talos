import type { ContextCandidate } from "./context-candidate.js";
import { buildSupersessionGraph } from "./supersession-graph.js";
import { estimateCandidateTokens } from "./context-candidate.js";

export type LintSeverity = "info" | "warn" | "error";

export interface LintFinding {
  readonly code:
    | "duplicate"
    | "stale"
    | "missing_decision"
    | "missing_vision"
    | "budget_exceeded"
    | "conflict";
  readonly severity: LintSeverity;
  readonly message: string;
  readonly ids?: readonly string[];
}

export interface LintInput {
  readonly selected: readonly ContextCandidate[];
  readonly tokenBudget?: number;
  readonly renderedTokens?: number;
  readonly hasVision?: boolean;
  readonly hasActiveDecisions?: boolean;
}

export interface LintReport {
  readonly findings: readonly LintFinding[];
  readonly cleaned: readonly ContextCandidate[];
  readonly ok: boolean;
}

export function lintContext(input: LintInput): LintReport {
  const findings: LintFinding[] = [];
  const selected = input.selected;

  const graph = buildSupersessionGraph(selected);
  const staleIds: string[] = [];
  const active = selected.filter((candidate) => {
    const stale = candidate.status !== "active" || graph.superseded.has(candidate.id);
    if (stale) staleIds.push(candidate.id);
    return !stale;
  });
  if (staleIds.length) {
    findings.push({ code: "stale", severity: "warn", message: `rimosse ${staleIds.length} memorie obsolete/superseded`, ids: staleIds });
  }

  const roomKeys = new Map<string, string>();
  for (const candidate of active) {
    if (candidate.kind === "room" && candidate.domain === "rooms" && candidate.subject === candidate.summary) {
      roomKeys.set(JSON.stringify([candidate.scopeId, localRoomId(candidate)]), roomContentKey(candidate, localRoomId(candidate)));
    }
  }
  const linkedIds = new Set(active.flatMap((candidate) => candidate.links));
  const seenId = new Set<string>();
  const seenContent = new Set<string>();
  const dedupDropped: string[] = [];
  const cleaned: ContextCandidate[] = [];
  for (const c of active) {
    let contentKey = c.subject || c.summary || c.body
      ? JSON.stringify([c.kind, c.domain, c.scopeId, c.subject, c.summary, c.body,
        c.trust, c.dependency, [...c.links].sort(), [...c.terms].sort(), c.createdAt]) : "";
    if (c.kind === "room" && c.domain === "rooms") {
      const mirrorKey = roomContentKey(c, c.subject);
      const canonicalKey = roomKeys.get(JSON.stringify([c.scopeId, c.subject]));
      contentKey = canonicalKey === mirrorKey ? mirrorKey : roomContentKey(c, localRoomId(c));
    }
    if (linkedIds.has(c.id)) contentKey = "";
    if (seenId.has(c.id) || (contentKey && seenContent.has(contentKey))) {
      dedupDropped.push(c.id);
      continue;
    }
    seenId.add(c.id);
    if (contentKey) seenContent.add(contentKey);
    cleaned.push(c);
  }
  if (dedupDropped.length) {
    findings.push({ code: "duplicate", severity: "info", message: `rimossi ${dedupDropped.length} duplicati`, ids: dedupDropped });
  }

  const presentIds = new Set(cleaned.map((c) => c.id));
  const conflicts = cleaned.filter((c) => c.supersededBy && presentIds.has(c.supersededBy)).map((c) => c.id);
  if (conflicts.length) {
    findings.push({ code: "conflict", severity: "warn", message: `contraddizioni residue (supersededBy presente)`, ids: conflicts });
  }

  if (input.hasVision === false) {
    findings.push({ code: "missing_vision", severity: "warn", message: "Vision assente: rischio drift dalla stella polare" });
  }

  if (input.hasActiveDecisions && !cleaned.some((c) => c.kind === "decision")) {
    findings.push({ code: "missing_decision", severity: "warn", message: "decisioni attive non incluse nel contesto" });
  }

  if (input.tokenBudget !== undefined && input.tokenBudget >= 0) {
    const used = input.renderedTokens ?? cleaned.reduce((sum, c) => sum + estimateCandidateTokens(c, "body"), 0);
    if (used > input.tokenBudget) {
      findings.push({
        code: "budget_exceeded",
        severity: "error",
        message: `budget superato: ${used} > ${input.tokenBudget} token`,
      });
    }
  }

  const ok = !findings.some((f) => f.severity === "error");
  return { findings, cleaned, ok };
}

function localRoomId(candidate: ContextCandidate): string {
  const prefix = candidate.scopeId ? `${candidate.scopeId}::` : "";
  return prefix && candidate.id.startsWith(prefix) ? candidate.id.slice(prefix.length) : candidate.id;
}

function roomContentKey(candidate: ContextCandidate, roomId: string): string {
  return JSON.stringify([
    "room", candidate.scopeId, roomId, candidate.summary, candidate.body,
    candidate.trust, candidate.dependency, [...candidate.links].sort(),
  ]);
}

export function formatLintReport(report: LintReport): string {
  if (!report.findings.length) return "[CONTEXT_LINT] ok: nessun problema";
  const lines = ["[CONTEXT_LINT]"];
  for (const f of report.findings) {
    const ids = f.ids?.length ? ` [${f.ids.join(", ")}]` : "";
    lines.push(`@${f.code}[${f.severity}]: ${f.message}${ids}`);
  }
  lines.push(`OUTPUT: ${report.ok ? "pack approvato" : "pack DA CORREGGERE (errori presenti)"}`);
  return lines.join("\n");
}
