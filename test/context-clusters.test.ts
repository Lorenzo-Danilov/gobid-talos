import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeCandidate, type ContextCandidate } from "../src/gobidgroup/context-candidate.js";
import { ContextSearchIndex } from "../src/gobidgroup/context-search-index.js";
import { retrieve } from "../src/gobidgroup/context-retriever.js";
import { buildClusterIndex, formatRecallTopics, recallTopics, retrieveClustered, topicSummary } from "../src/gobidgroup/context-clusters.js";
import { expandQuery, tokenize } from "../src/gobidgroup/lexical-search.js";

function topic(name: string, detail: string, prefix: string): ContextCandidate[] {
  const root = normalizeCandidate({
    id: `${prefix}/T1`, kind: "task", subject: `${name} :: board`,
    summary: `${name} serve per vedere i task del team`, terms: name.split(" "), links: [`${prefix}/T1/S1`],
  });
  const step = normalizeCandidate({
    id: `${prefix}/T1/S1`, kind: "task", subject: `${name} :: board`,
    summary: detail, terms: detail.split(" "), links: [root.id],
  });
  return [root, step];
}

test("cluster: soggetto e link uniscono un argomento, argomenti diversi restano separati", () => {
  const pool = [...topic("task project", "porta database 5433", "A"), ...topic("olympus sprint", "porta database 5444", "B")];
  const clusters = buildClusterIndex(new ContextSearchIndex(pool));
  assert.equal(clusters.clusters.length, 2);
  assert.equal(clusters.clusterOf.get("A/T1"), clusters.clusterOf.get("A/T1/S1"));
  assert.notEqual(clusters.clusterOf.get("A/T1"), clusters.clusterOf.get("B/T1"));
  assert.equal(clusters.clusters.find((c) => c.members.some((m) => m.id === "A/T1"))?.label, "task project :: board");
});

test("cluster: un hub non fonde gli argomenti che collega", () => {
  const leaves = Array.from({ length: 20 }, (_, i) => normalizeCandidate({
    id: `L${i}`, kind: "note", subject: `argomento ${i}`, summary: `foglia ${i}`, links: ["HUB"],
  }));
  const hub = normalizeCandidate({ id: "HUB", kind: "note", subject: "radice", summary: "radice", links: leaves.map((l) => l.id) });
  const clusters = buildClusterIndex(new ContextSearchIndex([hub, ...leaves]));
  assert.ok(clusters.clusters.length > 10);
});

test("recall a cluster: il nome dell'argomento porta al dettaglio giusto", () => {
  const pool = [
    ...topic("task project", "porta database 5433", "A"),
    ...topic("olympus sprint", "porta database 5444", "B"),
    ...topic("gestionale corsi", "porta database 5455", "C"),
  ];
  const index = new ContextSearchIndex(pool);
  const clusters = buildClusterIndex(index);
  const out = retrieveClustered(pool, index, clusters, { query: "task project porta database", limit: 3 });
  assert.equal(out.topics[0]?.cluster.label, "task project :: board");
  const ids = out.results.map((r) => r.candidate.id);
  assert.ok(ids.indexOf("A/T1/S1") >= 0);
  assert.ok(ids.indexOf("A/T1/S1") < Math.max(ids.indexOf("B/T1/S1"), ids.indexOf("C/T1/S1")));
});

test("recall a cluster: se i cluster non bastano completa con la ricerca piatta", () => {
  const pool = [...topic("task project", "porta database", "A"), ...topic("olympus sprint", "porta database", "B")];
  const index = new ContextSearchIndex(pool);
  const out = retrieveClustered(pool, index, buildClusterIndex(index), { query: "task project porta", limit: 4, maxClusters: 1 });
  const flat = retrieve(pool, { query: "task project porta", limit: 4, index });
  assert.deepEqual(new Set(out.results.map((r) => r.candidate.id)), new Set(flat.map((r) => r.candidate.id)));
  assert.equal(out.results[0]?.candidate.id.startsWith("A/"), true);
});

test("argomenti collegati: conteggi e riga per il prompt", () => {
  const pool = [...topic("task project", "porta database", "A"), ...topic("olympus sprint", "deploy pipeline", "B")];
  const topics = recallTopics(buildClusterIndex(new ContextSearchIndex(pool)), "task project");
  assert.equal(topics.length, 2);
  assert.equal(topics[0]?.cluster.label, "task project :: board");
  assert.ok((topics[0]?.score ?? 0) > (topics[1]?.score ?? 0));
  assert.equal(topics[0]?.matches, 2);
  assert.equal(formatRecallTopics(topics.map(topicSummary), 1), "@recall[argomenti]: task project :: board (2)");
});

test("indice lessicale: scoreSubset coincide con score sui documenti scelti", () => {
  const pool = [...topic("task project", "porta database", "A"), ...topic("olympus sprint", "porta databse", "B")];
  const index = new ContextSearchIndex(pool);
  const query = expandQuery(tokenize("project database"), new Map());
  const full = new Map(index.lexical.score(query).map((s) => [s.ref.id, s.score]));
  const subset = index.lexical.scoreSubset(query, ["A/T1/S1", "B/T1/S1"]);
  assert.equal(subset.length, 2);
  for (const s of subset) assert.ok(Math.abs(s.score - (full.get(s.ref.id) ?? -1)) < 1e-9);
});

test("cluster incrementali: chi non cambia resta com'e', il nuovo entra nel suo argomento", () => {
  const pool = [...topic("task project", "porta database", "A"), ...topic("olympus sprint", "deploy pipeline", "B")];
  const index = new ContextSearchIndex(pool);
  const first = buildClusterIndex(index);
  const extra = normalizeCandidate({ id: "A/T1/S2", kind: "task", subject: "task project :: board", summary: "nuovo passo", links: ["A/T1"] });
  const next = buildClusterIndex(new ContextSearchIndex([...pool, extra], index), {}, first);
  assert.equal(next.clusterOf.get("A/T1/S2")?.id, next.clusterOf.get("A/T1")?.id);
  const untouched = first.clusterOf.get("B/T1")!.id;
  assert.equal(next.state.docs.get(untouched)?.tokens, first.state.docs.get(untouched)?.tokens, "centroide riusato per identita'");
  assert.equal(next.clusters.length, first.clusters.length);
});

test("cluster incrementali: troppi cambi ricostruiscono da zero", () => {
  const pool = [...topic("task project", "porta database", "A")];
  const first = buildClusterIndex(new ContextSearchIndex(pool));
  const many = Array.from({ length: 80 }, (_, i) => normalizeCandidate({ id: `N${i}`, kind: "note", subject: `nota ${i}`, summary: `testo ${i}` }));
  const next = buildClusterIndex(new ContextSearchIndex([...pool, ...many]), {}, first);
  assert.equal(next.state.nextId, next.clusters.length + 1);
});
