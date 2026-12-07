import type { ContextCandidate } from "./context-candidate.js";
import { estimateTokens } from "./budget-allocator.js";

export interface RenderedSelection<T> {
  readonly text: string;
  readonly included: readonly T[];
  readonly excluded: readonly T[];
}

export function packRendered<T>(
  items: readonly T[],
  render: (item: T) => string,
  maxTokens: number,
  envelope: { readonly before?: string; readonly after?: string } = {},
): RenderedSelection<T> {
  const included: T[] = [];
  const excluded: T[] = [];
  const blocks: string[] = [];
  const before = envelope.before?.trim() ?? "";
  const after = envelope.after?.trim() ?? "";
  let count = Number(Boolean(before)) + Number(Boolean(after));
  let chars = before.length + after.length + (count > 1 ? 2 : 0);
  for (const item of items) {
    const block = render(item).trim();
    const nextChars = chars + block.length + (count > 0 ? 2 : 0);
    if (block && Math.ceil(nextChars / 4) <= maxTokens) {
      blocks.push(block);
      included.push(item);
      chars = nextChars;
      count += 1;
    } else {
      excluded.push(item);
    }
  }
  const text = included.length ? joinBlocks(before, ...blocks, after) : "";
  return { text, included, excluded };
}

export function remainingTokens(budget: number, prefix: string): number {
  return Math.max(0, budget - (prefix ? estimateTokens(`${prefix}\n\n`) : 0));
}

export function renderControlLane(candidates: readonly ContextCandidate[], tokenBudget: number): RenderedSelection<ContextCandidate> {
  return packRendered(candidates, (candidate) =>
    `@control[${candidate.id}/${candidate.kind}]: ${oneLine(candidate.summary || candidate.subject, 180)}`,
  tokenBudget, {
    before: "[CONTROL_LANE]\nFonte autoritativa: non dichiarare completati task aperti e non contraddire decisioni attive.",
    after: "[/CONTROL_LANE]",
  });
}

export function renderHandle(candidate: ContextCandidate): string {
  return `@handle[${candidate.id}]: kind=${candidate.kind}, "${oneLine(candidate.summary, 90)}"`;
}

export const HANDLE_GUIDE = "HANDLES (usa recall <id> per espandere quando serve il dettaglio):";

export function renderEvidence(candidate: ContextCandidate): string {
  return [
    `[EVIDENCE:${candidate.id}]`,
    `domain=${candidate.domain}`,
    `kind=${candidate.kind}`,
    `subject=${oneLine(candidate.subject, 100)}`,
    `summary="${oneLine(candidate.summary, 160)}"`,
    `confidence=${candidate.trust}`,
    `supersededBy=${candidate.supersededBy ?? "null"}`,
    candidate.body ? `body="${oneLine(candidate.body, 400)}"` : "",
  ].filter(Boolean).join("\n");
}

function oneLine(value: string, max: number): string {
  const text = value.replace(/\s+/g, " ").trim().replace(/"/g, "'");
  return text.length > max ? text.slice(0, max - 1).trimEnd() + "…" : text;
}

export function joinBlocks(...blocks: readonly string[]): string {
  return blocks.map((block) => block.trim()).filter(Boolean).join("\n\n");
}
