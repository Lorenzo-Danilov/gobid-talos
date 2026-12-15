import { test } from "node:test";
import assert from "node:assert/strict";
import {
  capsuleFromCandidate,
  capsulesFromCandidates,
  withExpansion,
  isCapsuleStale,
  confidenceWeightOf,
  EXPANSION_LEVELS,
} from "../src/gobidgroup/context-capsule.js";
import { normalizeCandidate, type ContextCandidate } from "../src/gobidgroup/context-candidate.js";

function cand(over: Partial<ContextCandidate> = {}): ContextCandidate {
  return normalizeCandidate({
    id: over.id ?? "D1",
    kind: over.kind ?? "decision",
    domain: over.domain ?? "decisions",
    subject: over.subject ?? "crm/ui",
    summary: over.summary ?? "rifare la pagina da zero",
    body: over.body ?? "Il layout precedente era troppo piatto. Va rifatto.",
    terms: over.terms ?? ["crm", "ui", "layout"],
    createdAt: over.createdAt ?? 1_000,
    trust: over.trust ?? "high",
    status: over.status ?? "active",
    supersededBy: over.supersededBy ?? null,
    dependency: over.dependency ?? false,
    scopeId: over.scopeId ?? null,
  });
}

test("capsuleFromCandidate: header + summary + recall + metrics", () => {
  const c = capsuleFromCandidate(cand(), { now: 1_000 });
  assert.equal(c.header.id, "D1");
  assert.equal(c.header.type, "decision");
  assert.equal(c.header.status, "active");
  assert.equal(c.header.confidence, "high");
  assert.ok(c.summary.length > 0);
  assert.equal(c.recall.id, "D1");
  assert.ok(c.metrics.tokenCost > 0);
  assert.ok(c.metrics.utility > 0 && c.metrics.utility <= 1);
  assert.ok(c.metrics.freshness >= 0 && c.metrics.freshness <= 1);
});

test("capsuleFromCandidate: decisione attiva ha proof popolata", () => {
  const c = capsuleFromCandidate(cand({ kind: "decision" }), { now: 1_000 });
  assert.ok(c.proof.length > 0, "decisione deve avere proof");
});

test("capsuleFromCandidate: stale abbassa utility", () => {
  const active = capsuleFromCandidate(cand({ status: "active" }), { now: 1_000 });
  const stale = capsuleFromCandidate(cand({ status: "superseded", supersededBy: "D2" }), { now: 1_000 });
  assert.ok(stale.metrics.utility < active.metrics.utility);
  assert.equal(isCapsuleStale(stale), true);
  assert.equal(isCapsuleStale(active), false);
});

test("capsuleFromCandidate: deterministico", () => {
  const a = capsuleFromCandidate(cand(), { now: 5_000 });
  const b = capsuleFromCandidate(cand(), { now: 5_000 });
  assert.deepEqual(a, b);
});

test("withExpansion: immutabile, cambia solo il livello", () => {
  const c = capsuleFromCandidate(cand(), { now: 1_000 });
  const e = withExpansion(c, 4);
  assert.equal(e.expansionLevel, 4);
  assert.equal(c.expansionLevel, 1, "originale invariato");
  assert.equal(withExpansion(c, 1), c, "stesso livello -> stesso oggetto");
});

test("capsulesFromCandidates: mantiene ordine e cardinalita'", () => {
  const list = capsulesFromCandidates([cand({ id: "A" }), cand({ id: "B" })], { now: 1 });
  assert.deepEqual(list.map((c) => c.header.id), ["A", "B"]);
});

test("confidenceWeightOf: monotono high>medium>low", () => {
  assert.ok(confidenceWeightOf("high") > confidenceWeightOf("medium"));
  assert.ok(confidenceWeightOf("medium") > confidenceWeightOf("low"));
});

test("EXPANSION_LEVELS: 0..4", () => {
  assert.deepEqual([...EXPANSION_LEVELS], [0, 1, 2, 3, 4]);
});

test("capsuleFromCandidate: un corpo in notazione a indice non diventa il motivo della capsula", () => {
  const indexed = capsuleFromCandidate(cand({ kind: "file", domain: "code", summary: "contratto run: export function run()",
    body: "INDICE\n1 = src/a.ts\n2 = run\n\nDEFINIZIONI\n@evento[code.contract.changed]: file=src/a.ts" }), { now: 1_000 });
  assert.equal(indexed.reason, "");
  assert.equal(indexed.summary, "contratto run: export function run()");
  assert.match(capsuleFromCandidate(cand(), { now: 1_000 }).reason, /layout precedente/);
});
