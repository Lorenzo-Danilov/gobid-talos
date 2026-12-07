import { bm25Score, buildSynonyms, expandQuery, tokenize, type IndexedDoc } from "../gobidgroup/lexical-search.js";
import type { RadarHit } from "./tool-space.js";

export const TEXT_WEIGHT = 0.5;
export const RERANK_POOL_FACTOR = 4;
export const MIN_RERANK_POOL = 20;

const SYNONYMS = buildSynonyms();
const NAME_REPEAT = 3;

export interface TextHit extends RadarHit {
  readonly text: number;
  readonly score: number;
}

export function rerankPool(limit: number): number {
  return Math.max(MIN_RERANK_POOL, limit * RERANK_POOL_FACTOR);
}

export function rerankByText(
  candidates: readonly RadarHit[],
  describe: (tool: string) => string,
  text: string,
  limit: number,
): readonly TextHit[] {
  const terms = expandQuery(tokenize(text), SYNONYMS);
  const docs: IndexedDoc<RadarHit>[] = candidates.map((hit) => {
    const name = tokenize(hit.tool.split(/[_.:-]+/).join(" "));
    return { ref: hit, tokens: [...Array.from({ length: NAME_REPEAT }, () => name).flat(), ...tokenize(describe(hit.tool))] };
  });
  const raw = terms.length ? bm25Score(docs, terms) : [];
  const best = Math.max(0, ...raw.map((doc) => doc.score));
  const textOf = new Map(raw.map((doc) => [doc.ref.tool, best > 0 ? doc.score / best : 0]));
  return candidates
    .map((hit): TextHit => {
      const share = textOf.get(hit.tool) ?? 0;
      return { ...hit, text: Number(share.toFixed(4)), score: hit.cos + TEXT_WEIGHT * share };
    })
    .sort((a, b) => b.score - a.score || b.cos - a.cos || a.tool.localeCompare(b.tool))
    .slice(0, Math.max(1, limit));
}
