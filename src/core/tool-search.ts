import { STOP, bm25Score, buildSynonyms, expandQuery, foldAccents, tokenize, type IndexedDoc } from "../gobidgroup/lexical-search.js";
import { TOOL_KEYWORDS } from "./tool-keywords.js";
import type { ToolFacts } from "./tool-space-defaults.js";

export const SEARCH_POOL = 50;

const SYNONYMS = buildSynonyms();
const NAME_REPEAT = 3;
const GRAM_NAME_REPEAT = 2;
const GRAM = 3;
const FUSION_OFFSET = 20;
const ANGLE_WEIGHT = 0.75;

export interface ToolSearchHit {
  readonly tool: string;
  readonly score: number;
}

export interface ToolSearchIndex {
  readonly rank: (text: string, angular: readonly string[]) => readonly ToolSearchHit[];
}

type Grams = ReadonlyMap<string, number>;

const words = (name: string): string => name.split(/[_.:-]+/).join(" ");
const keywords = (name: string): string => Object.hasOwn(TOOL_KEYWORDS, name) ? TOOL_KEYWORDS[name]! : "";
const damped = (count: number): number => 1 + Math.log(count);

function grams(text: string): Grams {
  const counts = new Map<string, number>();
  for (const word of foldAccents(text.toLowerCase()).split(/[^a-z0-9]+/).filter((part) => part.length > 1 && !STOP.has(part))) {
    const padded = ` ${word} `;
    for (let i = 0; i + GRAM <= padded.length; i++) {
      const gram = padded.slice(i, i + GRAM);
      counts.set(gram, (counts.get(gram) ?? 0) + 1);
    }
  }
  return counts;
}

function wordRanking(facts: readonly ToolFacts[]): (text: string) => readonly string[] {
  const docs: IndexedDoc<string>[] = facts.map((fact) => {
    const name = tokenize(words(fact.name));
    return { ref: fact.name, tokens: [
      ...Array.from({ length: NAME_REPEAT }, () => name).flat(),
      ...tokenize((fact.capabilities ?? []).join(" ").replace(/\./g, " ")),
      ...tokenize(keywords(fact.name)),
      ...tokenize(fact.description ?? ""),
    ] };
  });
  return (text) => {
    const terms = expandQuery(tokenize(text).filter((term) => /[a-z0-9]/.test(term)), SYNONYMS);
    if (!terms.length) return [];
    return [...bm25Score(docs, terms)].filter((doc) => doc.score > 0)
      .sort((a, b) => b.score - a.score || a.ref.localeCompare(b.ref)).map((doc) => doc.ref);
  };
}

function gramRanking(facts: readonly ToolFacts[]): (text: string) => readonly string[] {
  const docs = facts.map((fact) => ({ tool: fact.name, grams: grams(`${`${words(fact.name)} `.repeat(GRAM_NAME_REPEAT)}${keywords(fact.name)} ${fact.description ?? ""}`) }));
  const frequency = new Map<string, number>();
  for (const doc of docs) for (const gram of doc.grams.keys()) frequency.set(gram, (frequency.get(gram) ?? 0) + 1);
  const rarity = (gram: string): number => Math.log(1 + docs.length / (1 + (frequency.get(gram) ?? 0)));
  const length = (counts: Grams): number =>
    Math.sqrt([...counts].reduce((sum, [gram, count]) => sum + (damped(count) * rarity(gram)) ** 2, 0)) || 1;
  const lengths = docs.map((doc) => length(doc.grams));
  return (text) => {
    const query = [...grams(text)].map(([gram, count]) => ({ gram, weight: damped(count) * rarity(gram) ** 2 }));
    return docs.map((doc, index) => ({
      tool: doc.tool,
      score: query.reduce((sum, { gram, weight }) => sum + weight * (doc.grams.has(gram) ? damped(doc.grams.get(gram)!) : 0), 0) / lengths[index]!,
    })).filter((doc) => doc.score > 0).sort((a, b) => b.score - a.score || a.tool.localeCompare(b.tool)).map((doc) => doc.tool);
  };
}

export function buildToolSearch(facts: readonly ToolFacts[]): ToolSearchIndex {
  const byWord = wordRanking(facts), byGram = gramRanking(facts);
  return {
    rank: (text, angular) => {
      const fused = new Map<string, number>();
      for (const { weight, ranking } of [{ weight: 1, ranking: byWord(text) }, { weight: 1, ranking: byGram(text) }, { weight: ANGLE_WEIGHT, ranking: angular }]) {
        ranking.slice(0, SEARCH_POOL).forEach((tool, position) => fused.set(tool, (fused.get(tool) ?? 0) + weight / (FUSION_OFFSET + position)));
      }
      const best = Math.max(0, ...fused.values());
      return [...fused].map(([tool, score]) => ({ tool, score: score / best }))
        .sort((a, b) => b.score - a.score || a.tool.localeCompare(b.tool));
    },
  };
}
