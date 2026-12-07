import { bm25Score, buildSynonyms, expandQuery, tokenize, type IndexedDoc } from "../gobidgroup/lexical-search.js";
import { listMemories, type MemoryEntry } from "./project-memory.js";

export interface MemoryHit {
  readonly entry: MemoryEntry;
  readonly score: number;
}

const SYNONYMS = buildSynonyms();
const HEAD_REPEAT = 3;
const SUPERSEDED_FACTOR = 0.3;

export function searchMemories(dir: string, query: string, limit = 8): readonly MemoryHit[] {
  const terms = expandQuery(tokenize(query), SYNONYMS);
  if (!terms.length) return [];
  const docs: IndexedDoc<MemoryEntry>[] = listMemories(dir).map((entry) => {
    const head = tokenize(`${entry.name.split("-").join(" ")} ${entry.description}`);
    return { ref: entry, tokens: [...Array.from({ length: HEAD_REPEAT }, () => head).flat(), ...tokenize(`${entry.source ?? ""} ${entry.body}`)] };
  });
  return bm25Score(docs, terms)
    .filter((hit) => hit.score > 0)
    .map((hit) => ({ entry: hit.ref, score: hit.ref.supersededBy ? hit.score * SUPERSEDED_FACTOR : hit.score }))
    .sort((a, b) => b.score - a.score || a.entry.name.localeCompare(b.entry.name))
    .slice(0, Math.max(1, limit));
}
