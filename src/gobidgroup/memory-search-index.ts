type Postings = number[] | Uint32Array;

const COMPACT_FROM = 8;

export class MemorySearchIndex {
  private readonly postings = new Map<string, Postings>();
  private docs = 0;
  private dirty = false;

  get size(): number {
    return this.docs;
  }

  add(tokens: readonly string[]): void {
    const doc = this.docs++;
    this.dirty = true;
    const counts = new Map<string, number>();
    for (const token of tokens) counts.set(token, (counts.get(token) ?? 0) + 1);
    for (const [token, count] of counts) {
      const list = this.postings.get(token);
      if (!list) this.postings.set(token, [doc, count]);
      else if (Array.isArray(list)) list.push(doc, count);
      else {
        const grown = Array.from(list);
        grown.push(doc, count);
        this.postings.set(token, grown);
      }
    }
  }

  compact(): void {
    if (!this.dirty) return;
    this.dirty = false;
    for (const [token, list] of this.postings) {
      if (Array.isArray(list) && list.length >= COMPACT_FROM) this.postings.set(token, Uint32Array.from(list));
    }
  }

  clear(): void {
    this.postings.clear();
    this.docs = 0;
    this.dirty = false;
  }

    scores(queryTokens: readonly string[], n: number): Float64Array {
    const out = new Float64Array(this.docs);
    for (const token of queryTokens) {
      const list = this.postings.get(token);
      if (!list) continue;
      const idf = Math.log(1 + n / (list.length / 2));
      for (let k = 0; k < list.length; k += 2) {
        const doc = list[k]!, count = list[k + 1]!;
        out[doc] = out[doc]! + (count / (count + 1.2)) * idf;
      }
    }
    return out;
  }
}
