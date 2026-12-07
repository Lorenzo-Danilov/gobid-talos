import type { ContextCandidate } from "./context-candidate.js";

export interface ChainLink {
  readonly role: "goal" | "decision" | "reason" | "asset" | "state" | "next";
  readonly id: string | null;
  readonly text: string;
}

export interface ProofChain {
  readonly id: string;
  readonly links: readonly ChainLink[];
}

const CONTINUATION_RE = /\b(continu|riprend|riprist|vai avanti|prosegui|come avevamo|come deciso|migliora|aggiorna|finisci|completa)\w*/i;

export function isContinuationRequest(userText: string): boolean {
  return CONTINUATION_RE.test(userText ?? "");
}

export interface BuildChainOptions {
  readonly goal?: string;
  readonly nextAction?: string;
  readonly id?: string;
}

export function buildProofChain(
  candidates: readonly ContextCandidate[],
  opts: BuildChainOptions = {},
): ProofChain | null {
  const byRecency = [...candidates].sort(
    (a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id),
  );

  const decision = byRecency.find((c) => c.kind === "decision" && c.status === "active") ?? null;
  const reachable = decision ? reachableFrom(decision, candidates) : new Set<string>();
  const asset = byRecency.find((c) => reachable.has(c.id) && c.kind === "asset") ?? null;
  const state = byRecency.find(
    (c) => reachable.has(c.id) && (c.kind === "task" || c.kind === "room"),
  ) ?? null;

  const links: ChainLink[] = [];
  if (opts.goal) links.push({ role: "goal", id: null, text: oneLine(opts.goal, 160) });
  if (decision) {
    links.push({ role: "decision", id: decision.id, text: oneLine(decision.summary, 160) });
    const reason = extractReason(decision.body, decision.summary);
    if (reason) links.push({ role: "reason", id: decision.id, text: reason });
  }
  if (asset) links.push({ role: "asset", id: asset.id, text: oneLine(asset.summary, 160) });
  if (state) links.push({ role: "state", id: state.id, text: oneLine(state.summary, 160) });
  if (opts.nextAction) links.push({ role: "next", id: null, text: oneLine(opts.nextAction, 160) });

  if (links.length < 2) return null;
  return { id: opts.id ?? "chain-01", links };
}

function reachableFrom(
  root: ContextCandidate,
  candidates: readonly ContextCandidate[],
): ReadonlySet<string> {
  const byId = new Map(candidates.map((candidate) => [candidate.id, candidate]));
  const seen = new Set<string>([root.id]);
  const reachable = new Set<string>();
  const queue = [...root.links];

  for (let index = 0; index < queue.length; index += 1) {
    const id = queue[index]!;
    if (seen.has(id)) continue;
    seen.add(id);
    const candidate = byId.get(id);
    if (!candidate) continue;
    reachable.add(id);
    queue.push(...candidate.links);
  }

  return reachable;
}

export function renderProofChain(chain: ProofChain): string {
  const lines: string[] = [`[PROOF_CHAIN:${chain.id}]`];
  for (const link of chain.links) {
    const ref = link.id ? `${link.id} ` : "";
    lines.push(`${labelFor(link.role)} = ${ref}"${link.text}"`);
  }
  return lines.join("\n");
}

export function renderProofChains(chains: readonly ProofChain[]): string {
  return chains.filter(Boolean).map(renderProofChain).join("\n\n");
}

function labelFor(role: ChainLink["role"]): string {
  switch (role) {
    case "goal":
      return "goal";
    case "decision":
      return "decision";
    case "reason":
      return "reason";
    case "asset":
      return "asset";
    case "state":
      return "current_state";
    case "next":
      return "next_action";
  }
}

function extractReason(body: string, summary: string): string {
  const src = (body || summary || "").replace(/\s+/g, " ").trim();
  if (!src) return "";
  const firstSentence = src.split(/(?<=[.!?])\s/)[0] ?? src;
  return oneLine(firstSentence, 160);
}

function oneLine(value: string, max: number): string {
  const s = (value ?? "").replace(/\s+/g, " ").trim().replace(/"/g, "'");
  return s.length > max ? s.slice(0, max - 1).trimEnd() + "\u2026" : s;
}
