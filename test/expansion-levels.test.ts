import { test } from "node:test";
import assert from "node:assert/strict";
import {
  tokensAtLevel,
  utilityAtLevel,
  staleRiskAtLevel,
  bestExpansion,
  renderCapsule,
  renderCapsules,
} from "../src/gobidgroup/expansion-levels.js";
import { capsuleFromCandidate, withExpansion } from "../src/gobidgroup/context-capsule.js";
import { normalizeCandidate, type ContextCandidate } from "../src/gobidgroup/context-candidate.js";

function cand(over: Partial<ContextCandidate> = {}): ContextCandidate {
  return normalizeCandidate({
    id: over.id ?? "D1",
    kind: over.kind ?? "decision",
    domain: over.domain ?? "decisions",
    subject: over.subject ?? "crm/ui",
    summary: over.summary ?? "rifare la pagina da zero",
    body: over.body ?? "Il layout precedente era troppo piatto e poco premium. Va rifatto da capo.",
    terms: over.terms ?? ["crm", "ui"],
    createdAt: over.createdAt ?? 1_000,
    trust: over.trust ?? "high",
    status: over.status ?? "active",
    supersededBy: over.supersededBy ?? null,
    dependency: over.dependency ?? false,
    scopeId: over.scopeId ?? null,
  });
}

test("tokensAtLevel: monotono non-decrescente da R0 a R4", () => {
  const c = capsuleFromCandidate(cand(), { now: 1_000 });
  let prev = 0;
  for (const lvl of [0, 1, 2, 3, 4] as const) {
    const t = tokensAtLevel(c, lvl);
    assert.ok(t >= prev - 0, `R${lvl} non deve essere drasticamente minore`);
    prev = t;
  }
  assert.ok(tokensAtLevel(c, 4) >= tokensAtLevel(c, 0));
});

test("utilityAtLevel: cresce con il livello (rendimenti decrescenti)", () => {
  const c = capsuleFromCandidate(cand(), { now: 1_000 });
  assert.ok(utilityAtLevel(c, 4) >= utilityAtLevel(c, 1));
  assert.ok(utilityAtLevel(c, 1) >= utilityAtLevel(c, 0));
});

test("staleRiskAtLevel: 0 per attiva, cresce per stale", () => {
  const active = capsuleFromCandidate(cand({ status: "active" }), { now: 1_000 });
  const stale = capsuleFromCandidate(cand({ status: "superseded", supersededBy: "D2" }), { now: 1_000 });
  assert.equal(staleRiskAtLevel(active, 4), 0);
  assert.ok(staleRiskAtLevel(stale, 4) > staleRiskAtLevel(stale, 0));
});

test("bestExpansion: budget scarso -> livello piu' basso", () => {
  const c = capsuleFromCandidate(cand(), { now: 1_000 });
  const stretto = bestExpansion(c, { tokenBudget: 5 });
  const largo = bestExpansion(c, { tokenBudget: 100_000 });
  assert.ok(stretto <= largo, "budget stretto non espande piu' del largo");
});

test("bestExpansion: capsula stale compressa (livello basso)", () => {
  const stale = capsuleFromCandidate(cand({ status: "superseded", supersededBy: "D2" }), { now: 1_000 });
  const lvl = bestExpansion(stale, { tokenBudget: 2_000, staleWeight: 2 });
  assert.ok(lvl <= 2, `stale dovrebbe restare compressa, era R${lvl}`);
});

test("bestExpansion: deterministico", () => {
  const c = capsuleFromCandidate(cand(), { now: 1_000 });
  assert.equal(bestExpansion(c, { tokenBudget: 500 }), bestExpansion(c, { tokenBudget: 500 }));
});

test("renderCapsule: R0 handle, R3 evidence, R4 body", () => {
  const c = capsuleFromCandidate(cand(), { now: 1_000 });
  assert.ok(renderCapsule(c, 0).includes("@handle[D1]"));
  assert.ok(renderCapsule(c, 3).includes("[EVIDENCE:D1]"));
  assert.ok(renderCapsule(c, 4).includes("body=") || renderCapsule(c, 4).includes("proof="));
});

test("renderCapsules: usa il livello corrente di ogni capsula", () => {
  const a = withExpansion(capsuleFromCandidate(cand({ id: "A" }), { now: 1 }), 0);
  const b = withExpansion(capsuleFromCandidate(cand({ id: "B" }), { now: 1 }), 3);
  const out = renderCapsules([a, b]);
  assert.ok(out.includes("@handle[A]"));
  assert.ok(out.includes("[EVIDENCE:B]"));
});
