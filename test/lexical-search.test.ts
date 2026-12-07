import { test } from "node:test";
import assert from "node:assert/strict";
import {
  foldAccents,
  stem,
  normalizeToken,
  tokenize,
  buildSynonyms,
  expandQuery,
  bm25Score,
  type IndexedDoc,
} from "../src/gobidgroup/lexical-search.js";

test("lexical: foldAccents abbatte i diacritici comuni", () => {
  assert.equal(foldAccents("perché"), "perche");
  assert.equal(foldAccents("città"), "citta");
  assert.equal(foldAccents("naïve"), "naive");
  assert.equal(foldAccents("straße"), "strasse");
});

test("lexical: stem riduce le forme flesse IT/EN ma non sovra-aggrega", () => {
  assert.equal(stem("fatturazione"), "fattur");
  assert.equal(stem("calcoli"), "calcoli");
  assert.equal(stem("running"), "runn");
  assert.equal(stem("are"), "are");
  assert.equal(stem("src/fattura.py"), "src/fattura.py");
  assert.equal(stem("room-memory"), "room-memory");
});

test("lexical: normalizeToken combina lower+fold+stem", () => {
  assert.equal(normalizeToken("Fatturazióne"), "fattur");
});

test("lexical: tokenize filtra STOP e normalizza", () => {
  const toks = tokenize("Aggiungi la fatturazione e il calcolo dell'IVA");
  assert.ok(toks.includes("fattur"));
  assert.ok(toks.includes("calcolo"));
  assert.ok(!toks.includes("la"));
  assert.ok(!toks.includes("il"));
  assert.ok(!toks.includes("dell"));
  assert.ok(!toks.includes("aggiungi"));
});

test("lexical: buildSynonyms e' bidirezionale e normalizzato", () => {
  const syn = buildSynonyms([["errore", "bug", "difetto"]]);
  assert.ok((syn.get("error") ?? syn.get("errore")));
  const fromBug = syn.get(normalizeToken("bug")) ?? [];
  assert.ok(fromBug.includes(normalizeToken("errore")));
});

test("lexical: expandQuery pesa i sinonimi meno del termine esatto", () => {
  const syn = buildSynonyms([["file", "documento"]]);
  const ex = expandQuery([normalizeToken("file")], syn, 0.6);
  const file = ex.find((e) => e.term === normalizeToken("file"));
  const doc = ex.find((e) => e.term === normalizeToken("documento"));
  assert.equal(file?.weight, 1);
  assert.equal(doc?.weight, 0.6);
});

test("lexical: bm25 classifica il doc piu' pertinente in cima", () => {
  const docs: IndexedDoc<string>[] = [
    { ref: "A", tokens: tokenize("calcolo iva nella fattura") },
    { ref: "B", tokens: tokenize("giacenza di magazzino con prezzo medio ponderato") },
  ];
  const q = expandQuery(tokenize("magazzino giacenza"), buildSynonyms());
  const scored = bm25Score(docs, q).filter((s) => s.score > 0).sort((a, b) => b.score - a.score);
  assert.equal(scored[0]?.ref, "B");
});

test("lexical: bm25 trova match fuzzy su refusi/plurali", () => {
  const docs: IndexedDoc<string>[] = [
    { ref: "A", tokens: tokenize("configurazione del server backend") },
  ];
  const q = expandQuery(tokenize("configuraziome"), buildSynonyms());
  const scored = bm25Score(docs, q);
  assert.ok((scored[0]?.score ?? 0) > 0);
});
