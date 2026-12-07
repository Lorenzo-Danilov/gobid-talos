import type { ContextCandidate } from "./context-candidate.js";
import { CandidateLinks } from "./context-links.js";
import { LexicalIndex } from "./lexical-index.js";
import { tokenize, type IndexedDoc } from "./lexical-search.js";
import { activeCandidates } from "./supersession-graph.js";

export class ContextSearchIndex {
  readonly candidates: readonly ContextCandidate[];
  readonly docs: readonly IndexedDoc<ContextCandidate>[];
  readonly lexical: LexicalIndex<ContextCandidate>;
  readonly links: CandidateLinks;
  private readonly texts: ReadonlyMap<string, { readonly text: string; readonly tokens: readonly string[] }>;

  constructor(pool: readonly ContextCandidate[], previous?: ContextSearchIndex, dropSuperseded = true) {
    this.candidates = dropSuperseded ? activeCandidates(pool) : pool;
    const texts = new Map<string, { text: string; tokens: readonly string[] }>();
    this.docs = this.candidates.map((candidate) => {
      const text = candidate.terms.join(" ") + " " + candidate.subject + " " + candidate.summary + " " + candidate.body;
      const old = previous?.texts.get(candidate.id);
      const tokens = old?.text === text ? old.tokens : tokenize(text);
      texts.set(candidate.id, { text, tokens });
      return { ref: candidate, tokens };
    });
    this.texts = texts;
    this.lexical = new LexicalIndex(this.docs, (candidate) => candidate.id, previous?.lexical);
    this.links = new CandidateLinks(this.candidates);
  }
}
