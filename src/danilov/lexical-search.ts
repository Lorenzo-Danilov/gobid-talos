const FOLD: Readonly<Record<string, string>> = {
  à: "a", á: "a", â: "a", ã: "a", ä: "a", å: "a", ā: "a", ă: "a",
  è: "e", é: "e", ê: "e", ë: "e", ē: "e", ĕ: "e", ė: "e", ę: "e",
  ì: "i", í: "i", î: "i", ï: "i", ī: "i", ĭ: "i",
  ò: "o", ó: "o", ô: "o", õ: "o", ö: "o", ø: "o", ō: "o", ŏ: "o",
  ù: "u", ú: "u", û: "u", ü: "u", ū: "u", ŭ: "u",
  ç: "c", ñ: "n", ý: "y", ÿ: "y", ß: "ss",
};

export function foldAccents(s: string): string {
  let out = "";
  for (const ch of s) out += FOLD[ch] ?? ch;
  return out;
}

const SUFFIXES_IT = [
  "azioni", "azione", "amento", "amenti", "imento", "imenti",
  "zione", "zioni", "mente", "abile", "ibile", "anza", "enza",
  "issimo", "issima",
  "ando", "endo", "are", "ere", "ire", "ato", "ata", "ati", "ate",
  "uto", "uta", "uti", "ute", "ito", "ita", "iti", "ite",
  "ire", "ico", "ica", "ici", "iche", "oso", "osa", "osi", "ose",
];
const SUFFIXES_EN = [
  "ization", "isation", "ational", "fulness", "ousness", "iveness",
  "tion", "sion", "ment", "ness", "able", "ible", "ing", "edly",
  "ies", "ied", "ous", "ive", "ize", "ise", "er", "ed", "ly", "es", "s",
];

const MIN_STEM = 4;

export function stem(token: string): string {
  let t = token;
  if (/[._/-]/.test(t)) return t;
  for (const suf of SUFFIXES_IT) {
    if (t.length - suf.length >= MIN_STEM && t.endsWith(suf)) return t.slice(0, -suf.length);
  }
  for (const suf of SUFFIXES_EN) {
    if (t.length - suf.length >= MIN_STEM && t.endsWith(suf)) return t.slice(0, -suf.length);
  }
  return t;
}

export function normalizeToken(token: string): string {
  return stem(foldAccents(token.toLowerCase()));
}


export const DEFAULT_SYNONYMS: readonly (readonly string[])[] = [
  ["file", "documento", "doc"],
  ["errore", "error", "bug", "difetto", "guasto"],
  ["correggi", "fix", "ripara", "sistema", "risolvi"],
  ["test", "prova", "verifica", "collaudo"],
  ["funzione", "function", "metodo", "method"],
  ["cancella", "elimina", "rimuovi", "delete", "remove"],
  ["aggiungi", "inserisci", "add", "insert"],
  ["cerca", "ricerca", "search", "trova", "find"],
  ["memoria", "memory", "ricordo", "recall"],
  ["stanza", "room", "castello", "castle"],
  ["calcolo", "calcola", "computa", "compute", "conteggio"],
  ["magazzino", "giacenza", "inventario", "inventory", "scorta"],
  ["fattura", "fatturazione", "invoice", "billing"],
  ["utente", "user", "account", "profilo"],
  ["configura", "configurazione", "config", "imposta", "setting"],
  ["server", "backend", "servizio", "service"],
  ["pagina", "page", "schermata", "view", "vista"],
];

export type SynonymIndex = ReadonlyMap<string, readonly string[]>;

export function buildSynonyms(
  groups: readonly (readonly string[])[] = DEFAULT_SYNONYMS,
): SynonymIndex {
  const idx = new Map<string, Set<string>>();
  for (const group of groups) {
    const norm = [...new Set(group.map((t) => normalizeToken(t)).filter(Boolean))];
    for (const term of norm) {
      const set = idx.get(term) ?? new Set<string>();
      for (const other of norm) if (other !== term) set.add(other);
      idx.set(term, set);
    }
  }
  const out = new Map<string, readonly string[]>();
  for (const [k, v] of idx) out.set(k, [...v].sort());
  return out;
}

export interface WeightedTerm {
  readonly term: string;
  readonly weight: number;
}

export function expandQuery(
  tokens: readonly string[],
  synonyms: SynonymIndex,
  synonymWeight = 0.6,
): readonly WeightedTerm[] {
  const weight = new Map<string, number>();
  const bump = (t: string, w: number) => {
    if (!t) return;
    weight.set(t, Math.max(weight.get(t) ?? 0, w));
  };
  for (const tok of tokens) {
    bump(tok, 1);
    for (const syn of synonyms.get(tok) ?? []) bump(syn, synonymWeight);
  }
  return [...weight.entries()]
    .map(([term, w]) => ({ term, weight: w }))
    .sort((a, b) => (b.weight - a.weight) || a.term.localeCompare(b.term));
}


export const STOP: ReadonlySet<string> = new Set([
  "the", "and", "for", "this", "that", "with", "from", "into", "you", "are",
  "il", "lo", "la", "le", "gli", "un", "uno", "una", "di", "da", "in", "su",
  "al", "allo", "alla", "ai", "agli", "alle", "del", "dello", "della", "dei",
  "degli", "delle", "nel", "nella", "che", "con", "per", "non", "ed", "tra",
  "fra", "come", "piu", "gia", "poi", "anche", "ogni", "questo", "questa",
  "crea", "creare", "fai", "fare", "usa", "usare", "usando", "aggiungi",
  "aggiungere", "elenca", "elencare", "leggi", "leggere", "scrivi", "scrivere",
  "modifica", "modificare", "chiamato", "chiamata", "dentro", "parola", "parole",
  "strumento", "niente", "prosa", "quindi", "vuoi", "deve", "essere",
  "dell", "all", "nell", "sull", "dall", "quell", "un'",
]);

function rawTokens(s: string): string[] {
  return s.toLowerCase().match(/[a-z0-9_./-]{2,}/g) ?? [];
}

export function tokenize(s: string): string[] {
  const out: string[] = [];
  for (const raw of rawTokens(s)) {
    const folded = foldAccents(raw);
    if (STOP.has(folded)) continue;
    const norm = stem(folded);
    if (norm.length >= 2) out.push(norm);
  }
  return out;
}


export interface Bm25Params {
  readonly k1: number;
  readonly b: number;
  readonly fuzzyWeight: number;
}

export const DEFAULT_BM25: Bm25Params = { k1: 1.5, b: 0.75, fuzzyWeight: 0.45 };

export interface IndexedDoc<T> {
  readonly ref: T;
  readonly tokens: readonly string[];
}

export interface ScoredDoc<T> {
  readonly ref: T;
  readonly score: number;
}

function withinEditDistance(a: string, b: string, max: number): boolean {
  if (a === b) return true;
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > max) return false;
  let prev = Array.from({ length: lb + 1 }, (_, j) => j);
  for (let i = 1; i <= la; i += 1) {
    const curr = [i];
    let rowMin = i;
    for (let j = 1; j <= lb; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const v = Math.min(
        (prev[j] ?? 0) + 1,
        (curr[j - 1] ?? 0) + 1,
        (prev[j - 1] ?? 0) + cost,
      );
      curr[j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return false;
    prev = curr;
  }
  return (prev[lb] ?? Infinity) <= max;
}

export function fuzzyMatch(q: string, t: string): boolean {
  if (q.length >= 4 && (t.startsWith(q) || q.startsWith(t))) return true;
  if (Math.min(q.length, t.length) >= 5) return withinEditDistance(q, t, 1);
  return false;
}

export function bm25Score<T>(
  docs: readonly IndexedDoc<T>[],
  query: readonly WeightedTerm[],
  params: Bm25Params = DEFAULT_BM25,
): readonly ScoredDoc<T>[] {
  const n = docs.length || 1;
  const { k1, b, fuzzyWeight } = params;

  const df = new Map<string, number>();
  let totalLen = 0;
  const tfs = docs.map((d) => {
    const tf = new Map<string, number>();
    for (const t of d.tokens) tf.set(t, (tf.get(t) ?? 0) + 1);
    for (const t of tf.keys()) df.set(t, (df.get(t) ?? 0) + 1);
    totalLen += d.tokens.length;
    return tf;
  });
  const avgdl = totalLen / n || 1;

  const idf = (term: string): number => Math.log(1 + (n - (df.get(term) ?? 0) + 0.5) / ((df.get(term) ?? 0) + 0.5));

  const out: ScoredDoc<T>[] = docs.map((d, i) => {
    const tf = tfs[i] as Map<string, number>;
    const dl = d.tokens.length || 1;
    const norm = k1 * (1 - b + b * (dl / avgdl));
    let score = 0;
    for (const { term, weight } of query) {
      let f = tf.get(term) ?? 0;
      let qIdf = idf(term);
      let effWeight = weight;
      if (!f) {
        let bestF = 0;
        let bestTerm = "";
        for (const [docTerm, count] of tf) {
          if (fuzzyMatch(term, docTerm) && count > bestF) {
            bestF = count;
            bestTerm = docTerm;
          }
        }
        if (!bestF) continue;
        f = bestF;
        qIdf = idf(bestTerm);
        effWeight = weight * fuzzyWeight;
      }
      const tfNorm = (f * (k1 + 1)) / (f + norm);
      score += effWeight * qIdf * tfNorm;
    }
    return { ref: d.ref, score };
  });
  return out;
}
