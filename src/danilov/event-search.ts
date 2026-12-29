import { distinctNonEmpty } from "../core/values.js";

export interface EventSearchHit<E> {
  readonly event: E;
  readonly score: number;
}

export function searchEvents<E>(events: readonly E[], queryTokens: readonly string[], tokensOf: (event: E) => readonly string[], limit: number): readonly EventSearchHit<E>[] {
  const wanted = distinctNonEmpty(queryTokens);
  if (!wanted.length) return events.slice(-limit).reverse().map(event => ({ event, score: 0 }));
  const documentFrequency = new Map<string, number>();
  const documents = events.map(event => {
    const counts = new Map<string, number>();
    for (const token of tokensOf(event)) counts.set(token, (counts.get(token) ?? 0) + 1);
    for (const token of counts.keys()) documentFrequency.set(token, (documentFrequency.get(token) ?? 0) + 1);
    return { event, counts };
  });
  const total = events.length || 1;
  return documents.map(({ event, counts }) => {
    let score = 0;
    for (const token of wanted) {
      const count = counts.get(token) ?? 0;
      if (count) score += (count / (count + 1.2)) * Math.log(1 + total / (documentFrequency.get(token) ?? 1));
    }
    return { event, score };
  }).filter(hit => hit.score > 0).sort((a, b) => b.score - a.score).slice(0, limit);
}
