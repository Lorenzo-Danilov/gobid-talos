import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeCandidate, candidateFromEvent } from "../src/gobidgroup/context-candidate.js";
import { retrieve } from "../src/gobidgroup/context-retriever.js";

test("context retriever: espande i link strutturati senza citazioni testuali", () => {
  const root = normalizeCandidate({
    id: "D1",
    kind: "decision",
    summary: "Usare PKCE per il login OAuth",
    terms: ["pkce", "oauth"],
    links: ["F9"],
  });
  const linked = normalizeCandidate({
    id: "F9",
    kind: "file",
    subject: "src/auth/callback.ts",
    summary: "gestore callback",
    terms: ["callback"],
  });
  const result = retrieve([root, linked], { query: "pkce oauth", limit: 5 });
  assert.equal(result[0]?.candidate.id, "D1");
  const expanded = result.find((item) => item.candidate.id === "F9");
  assert.equal(expanded?.viaLink, true);
  assert.equal(expanded?.lexScore, 0);
  assert.ok((expanded?.graphScore ?? 0) > 0);
  assert.ok((expanded?.retrievalScore ?? 0) > 0);
});

test("context retriever: un link forte compete anche se i match lessicali saturano il limite", () => {
  const root = normalizeCandidate({
    id: "D1",
    kind: "decision",
    summary: "PKCE OAuth refresh token",
    terms: ["pkce", "oauth", "refresh", "token"],
    links: ["F9"],
  });
  const linked = normalizeCandidate({
    id: "F9",
    kind: "file",
    subject: "src/auth/callback.ts",
    summary: "implementazione del callback",
    terms: ["callback"],
  });
  const weakMatches = Array.from({ length: 8 }, (_, index) => normalizeCandidate({
    id: `N${index}`,
    kind: "note",
    summary: "nota generica OAuth",
    terms: ["oauth"],
  }));
  const result = retrieve([root, linked, ...weakMatches], {
    query: "pkce oauth refresh token",
    limit: 2,
  });
  assert.deepEqual(result.map((item) => item.candidate.id), ["D1", "F9"]);
  assert.equal(result[1]?.viaLink, true);
});

test("context retriever: la parentela di castello pesa meno di un link esplicito", () => {
  const root = normalizeCandidate({
    id: "master/T01",
    kind: "task",
    summary: "Correggere il parser OAuth",
    terms: ["oauth", "parser"],
    links: ["proof/E9"],
  });
  const sibling = normalizeCandidate({
    id: "master/T02",
    kind: "task",
    summary: "Aggiornare la documentazione",
    terms: ["documentazione"],
  });
  const proof = normalizeCandidate({
    id: "proof/E9",
    kind: "file",
    summary: "Regression test del parser",
    terms: ["regression"],
  });
  const result = retrieve([root, sibling, proof], { query: "oauth parser", limit: 3 });
  const siblingScore = result.find((item) => item.candidate.id === sibling.id)?.graphScore ?? 0;
  const proofScore = result.find((item) => item.candidate.id === proof.id)?.graphScore ?? 0;
  assert.ok(proofScore > siblingScore);
});

test("context retriever: una citazione id richiede confini e non confonde E1 con E10", () => {
  const root = normalizeCandidate({
    id: "D1",
    kind: "decision",
    summary: "OAuth dipende dalla prova E10",
    terms: ["oauth"],
  });
  const wrongPrefix = normalizeCandidate({
    id: "E1",
    kind: "note",
    summary: "Nota non collegata",
  });
  const exact = normalizeCandidate({
    id: "E10",
    kind: "note",
    summary: "Prova del refresh token",
  });
  const result = retrieve([root, wrongPrefix, exact], { query: "oauth", limit: 5 });
  assert.ok(result.some((item) => item.candidate.id === "E10" && item.viaLink));
  assert.ok(!result.some((item) => item.candidate.id === "E1"));
});

test("candidateFromEvent: preserva MemoryEvent.links", () => {
  const candidate = candidateFromEvent({
    id: "E1",
    type: "decision.made",
    domain: "decisions",
    subject: "scelta",
    summary: "scelta cache",
    body: "",
    terms: [],
    links: [{ rel: "implements", target: "E2" }],
    payload: {},
    createdAt: 1,
  });
  assert.deepEqual(candidate.links, ["E2"]);
});

test("context retriever: il namespace cross-scope non crea falsi fratelli di castello", () => {
  const oauth = normalizeCandidate({
    id: "old::E1",
    kind: "note",
    summary: "Errore OAuth nel refresh token",
    terms: ["oauth", "refresh"],
  });
  const css = normalizeCandidate({
    id: "old::E2",
    kind: "note",
    summary: "Colori CSS della dashboard",
    terms: ["css", "dashboard"],
  });
  const result = retrieve([oauth, css], { query: "oauth refresh", limit: 5 });
  assert.deepEqual(result.map((item) => item.candidate.id), ["old::E1"]);
});

test("context retriever: attraversa due hop strutturati senza overlap lessicale", () => {
  const decision = normalizeCandidate({
    id: "D1",
    kind: "decision",
    summary: "Usare PKCE per OAuth",
    terms: ["pkce", "oauth"],
    links: ["B1"],
  });
  const bridge = normalizeCandidate({
    id: "B1",
    kind: "task",
    summary: "Implementazione del callback",
    links: ["E1"],
  });
  const evidence = normalizeCandidate({
    id: "E1",
    kind: "file",
    subject: "test/auth-callback.test.ts",
    summary: "Prova di regressione della rotazione",
  });
  const result = retrieve([decision, bridge, evidence], { query: "pkce oauth", limit: 5 });
  const secondHop = result.find((item) => item.candidate.id === evidence.id);
  assert.deepEqual(result.map((item) => item.candidate.id), ["D1", "B1", "E1"]);
  assert.equal(secondHop?.viaLink, true);
  assert.equal(secondHop?.lexScore, 0);
  assert.ok((secondHop?.graphScore ?? 0) > 0);
});

test("context retriever: limita l'espansione di un hub rumoroso", () => {
  const noise = Array.from({ length: 30 }, (_, index) => normalizeCandidate({
    id: `N${String(index).padStart(2, "0")}`,
    kind: "note",
    summary: `Rumore non correlato ${index}`,
  }));
  const root = normalizeCandidate({
    id: "D1",
    kind: "decision",
    summary: "Incidente OAuth",
    terms: ["oauth", "incidente"],
    links: ["H1"],
  });
  const hub = normalizeCandidate({
    id: "H1",
    kind: "note",
    summary: "Indice aggregato",
    links: noise.map((item) => item.id),
  });
  const result = retrieve([root, hub, ...noise], { query: "oauth incidente", limit: 50 });
  assert.equal(result[0]?.candidate.id, root.id);
  assert.ok(result.some((item) => item.candidate.id === hub.id));
  assert.ok(result.length <= 14, `l'hub ha espanso ${result.length} candidati`);
  assert.ok(!result.some((item) => item.candidate.id === "N29"));
});

test("context retriever: un candidato graph-only non supera un match esatto", () => {
  const exact = normalizeCandidate({
    id: "D1",
    kind: "decision",
    summary: "OAuth refresh token",
    terms: ["oauth", "refresh", "token"],
    links: ["E1"],
  });
  const linked = normalizeCandidate({
    id: "E1",
    kind: "file",
    summary: "Evidenza strutturale senza le parole della query",
  });
  const verboseExact = normalizeCandidate({
    id: "D2",
    kind: "note",
    summary: "OAuth refresh token",
    body: "dettaglio irrilevante ".repeat(40),
  });
  const result = retrieve([verboseExact, linked, exact], { query: "oauth refresh token", limit: 3 });
  assert.deepEqual(result.map((item) => item.candidate.id), ["D1", "D2", "E1"]);
  assert.ok((result[0]?.retrievalScore ?? 0) > (result[1]?.retrievalScore ?? 0),
    "gli exact devono conservare l'ordine BM25");
  assert.ok((result[1]?.retrievalScore ?? 0) > (result[2]?.retrievalScore ?? 0),
    "la priorita' exact deve sopravvivere alla normalizzazione del compiler");
});

test("context retriever: senza espansione usa il fallback BM25 deterministico", () => {
  const b = normalizeCandidate({ id: "B", kind: "note", summary: "OAuth callback" });
  const a = normalizeCandidate({ id: "A", kind: "note", summary: "OAuth callback" });
  const result = retrieve([b, a], { query: "oauth callback", expandLinks: false, limit: 5 });
  assert.deepEqual(result.map((item) => item.candidate.id), ["A", "B"]);
  assert.ok(result.every((item) => item.graphScore === 0 && item.viaLink === false));
  assert.ok((result[0]?.retrievalScore ?? 0) > 0);
});
