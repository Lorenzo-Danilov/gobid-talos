import { DEFAULT_BM25, fuzzyMatch, type Bm25Params, type IndexedDoc, type ScoredDoc, type WeightedTerm } from "./lexical-search.js";

interface Posting { readonly count: number; readonly position: number }
interface Document<T> { readonly ref: T; readonly tokens: readonly string[]; readonly tf: ReadonlyMap<string, Posting> }

export class LexicalIndex<T> {
  private readonly documents: ReadonlyMap<string, Document<T>>;
  private readonly postings: ReadonlyMap<string, ReadonlyMap<string, Posting>>;
  private readonly tokenCount: number;
  private readonly fuzzy = new Map<string, readonly string[]>();

  constructor(docs: readonly IndexedDoc<T>[], key: (ref: T) => string, previous?: LexicalIndex<T>) {
    const documents = new Map<string, Document<T>>();
    const postings = new Map(previous?.postings);
    const changed = new Map<string, Map<string, Posting>>();
    let tokenCount = previous?.tokenCount ?? 0;
    const editPosting = (term: string): Map<string, Posting> => {
      let posting = changed.get(term);
      if (!posting) { posting = new Map(postings.get(term)); changed.set(term, posting); }
      return posting;
    };
    const remove = (id: string, doc: Document<T>) => {
      for (const term of doc.tf.keys()) editPosting(term).delete(id);
      tokenCount -= doc.tokens.length;
    };
    for (const doc of docs) {
      const id = key(doc.ref);
      const old = previous?.documents.get(id);
      if (old?.tokens === doc.tokens) {
        documents.set(id, { ...old, ref: doc.ref });
        continue;
      }
      if (old) remove(id, old);
      const tf = new Map<string, Posting>();
      for (const [position, term] of doc.tokens.entries()) {
        const oldTerm = tf.get(term);
        tf.set(term, { count: (oldTerm?.count ?? 0) + 1, position: oldTerm?.position ?? position });
      }
      for (const [term, posting] of tf) editPosting(term).set(id, posting);
      tokenCount += doc.tokens.length;
      documents.set(id, { ...doc, tf });
    }
    for (const [id, doc] of previous?.documents ?? []) if (!documents.has(id)) remove(id, doc);
    for (const [term, posting] of changed) {
      if (posting.size) postings.set(term, posting);
      else postings.delete(term);
    }
    this.documents = documents;
    this.postings = postings;
    this.tokenCount = tokenCount;
  }

  scoreSubset(query: readonly WeightedTerm[], ids: Iterable<string>, params: Bm25Params = DEFAULT_BM25): readonly ScoredDoc<T>[] {
    const n = this.documents.size || 1;
    const avgdl = this.tokenCount / n || 1;
    const idf = (term: string) => this.inverseFrequency(term, n);
    const terms = query.map(({ term, weight }) => ({ term, weight, idf: idf(term), similar: this.similar(term).map((word) => ({ word, idf: idf(word) })) }));
    const out: ScoredDoc<T>[] = [];
    for (const id of ids) {
      const doc = this.documents.get(id);
      if (!doc) continue;
      const norm = params.k1 * (1 - params.b + params.b * ((doc.tokens.length || 1) / avgdl));
      const tfNorm = (count: number) => count * (params.k1 + 1) / (count + norm);
      let score = 0;
      for (const term of terms) {
        const exact = doc.tf.get(term.term);
        if (exact) { score += term.weight * term.idf * tfNorm(exact.count); continue; }
        let best: (Posting & { readonly idf: number }) | undefined;
        for (const { word, idf: wordIdf } of term.similar) {
          const posting = doc.tf.get(word);
          if (posting && (!best || posting.count > best.count || posting.count === best.count && posting.position < best.position)) best = { ...posting, idf: wordIdf };
        }
        if (best) score += term.weight * params.fuzzyWeight * best.idf * tfNorm(best.count);
      }
      out.push({ ref: doc.ref, score });
    }
    return out;
  }

  rareDocs(term: string, max: number): readonly string[] {
    const posting = this.postings.get(term);
    return posting && posting.size <= max ? [...posting.keys()] : [];
  }

  private inverseFrequency(term: string, documents: number): number {
    const df = this.postings.get(term)?.size ?? 0;
    return Math.log(1 + (documents - df + 0.5) / (df + 0.5));
  }

  private similar(term: string): readonly string[] {
    let similar = this.fuzzy.get(term);
    if (!similar) {
      similar = [...this.postings.keys()].filter((word) => word !== term && fuzzyMatch(term, word));
      if (this.fuzzy.size >= 256) this.fuzzy.delete(this.fuzzy.keys().next().value!);
      this.fuzzy.set(term, similar);
    }
    return similar;
  }

  score(query: readonly WeightedTerm[], params: Bm25Params = DEFAULT_BM25): readonly ScoredDoc<T>[] {
    const n = this.documents.size || 1;
    const avgdl = this.tokenCount / n || 1;
    const scores = new Map<string, number>();
    const idf = (term: string) => this.inverseFrequency(term, n);
    const add = (id: string, posting: Posting, weight: number, term: string) => {
      const doc = this.documents.get(id)!;
      const norm = params.k1 * (1 - params.b + params.b * ((doc.tokens.length || 1) / avgdl));
      const tfNorm = posting.count * (params.k1 + 1) / (posting.count + norm);
      const contribution = weight * idf(term) * tfNorm;
      scores.set(id, (scores.get(id) ?? 0) + contribution);
    };
    for (const { term, weight } of query) {
      const exact = this.postings.get(term);
      for (const [id, posting] of exact ?? []) add(id, posting, weight, term);
      const similar = this.similar(term);
      const best = new Map<string, Posting & { readonly term: string }>();
      for (const word of similar) for (const [id, posting] of this.postings.get(word) ?? []) {
        if (exact?.has(id)) continue;
        const old = best.get(id);
        if (!old || posting.count > old.count || posting.count === old.count && posting.position < old.position) {
          best.set(id, { ...posting, term: word });
        }
      }
      for (const [id, posting] of best) add(id, posting, weight * params.fuzzyWeight, posting.term);
    }
    return [...this.documents].map(([id, doc]) => ({ ref: doc.ref, score: scores.get(id) ?? 0 }));
  }
}
