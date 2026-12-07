import { test } from "node:test";
import assert from "node:assert/strict";
import {
  computeBid,
  runTokenMarket,
  zonePrice,
  formatMarketResult,
  type MarketContext,
} from "../src/gobidgroup/token-market.js";
import { capsuleFromCandidate } from "../src/gobidgroup/context-capsule.js";
import { normalizeCandidate, type ContextCandidate } from "../src/gobidgroup/context-candidate.js";

function cand(over: Partial<ContextCandidate> = {}): ContextCandidate {
  return normalizeCandidate({
    id: over.id ?? "D1",
    kind: over.kind ?? "decision",
    domain: over.domain ?? "decisions",
    subject: over.subject ?? "crm/ui",
    summary: over.summary ?? "rifare la pagina da zero",
    body: over.body ?? "motivo del cambiamento di layout, dettagli vari.",
    terms: over.terms ?? ["crm", "ui"],
    createdAt: over.createdAt ?? 1_000,
    trust: over.trust ?? "high",
    status: over.status ?? "active",
    supersededBy: over.supersededBy ?? null,
    dependency: over.dependency ?? false,
    scopeId: over.scopeId ?? null,
  });
}

function ctx(over: Partial<MarketContext> = {}): MarketContext {
  return {
    tokenBudget: over.tokenBudget ?? 500,
    ...(over.relevance ? { relevance: over.relevance } : {}),
    ...(over.novelty ? { novelty: over.novelty } : {}),
    ...(over.expansion ? { expansion: over.expansion } : {}),
  };
}

test("computeBid: decisione attiva rilevante ha bid positivo", () => {
  const c = capsuleFromCandidate(cand(), { now: 1_000 });
  const bid = computeBid(c, ctx({ relevance: new Map([["D1", 1]]) }));
  assert.ok(bid.bid > 0);
  assert.ok(bid.tokenCost > 0);
});

test("computeBid: stale ha riskReduction negativo", () => {
  const stale = capsuleFromCandidate(cand({ status: "superseded", supersededBy: "D2" }), { now: 1_000 });
  const bid = computeBid(stale, ctx());
  assert.ok(bid.riskReduction <= 0);
});

test("runTokenMarket: ammette i bid alti, scarta col budget scarso", () => {
  const high = capsuleFromCandidate(cand({ id: "H", trust: "high", dependency: true }), { now: 1_000 });
  const low = capsuleFromCandidate(
    cand({ id: "L", trust: "low", status: "superseded", supersededBy: "X", body: "x".repeat(2000) }),
    { now: 1_000 },
  );
  const r = runTokenMarket([high, low], ctx({ tokenBudget: 60, relevance: new Map([["H", 1]]) }));
  const admittedIds = r.admitted.map((a) => a.bid.id);
  assert.ok(admittedIds.includes("H"), "la capsula forte deve entrare");
  assert.ok(r.tokensUsed <= 60, "rispetta il budget");
});

test("runTokenMarket: degrada il livello se non entra al desiderato", () => {
  const c = capsuleFromCandidate(cand({ body: "x".repeat(4000) }), { now: 1_000 });
  const r = runTokenMarket([c], ctx({ tokenBudget: 40, relevance: new Map([["D1", 1]]) }));
  assert.ok(r.tokensUsed <= 40);
});

test("runTokenMarket: deterministico", () => {
  const a = capsuleFromCandidate(cand({ id: "A" }), { now: 1 });
  const b = capsuleFromCandidate(cand({ id: "B" }), { now: 1 });
  const r1 = runTokenMarket([a, b], ctx());
  const r2 = runTokenMarket([b, a], ctx());
  assert.deepEqual(
    r1.admitted.map((x) => `${x.bid.id}:${x.level}`),
    r2.admitted.map((x) => `${x.bid.id}:${x.level}`),
  );
});

test("zonePrice: congestione alza, missionNeed abbassa, mai negativo", () => {
  const cong = zonePrice({ congestion: 0.9, stalePenalty: 0.1, missionNeed: 0 });
  const needed = zonePrice({ congestion: 0.9, stalePenalty: 0.1, missionNeed: 1 });
  assert.ok(cong > needed);
  assert.ok(needed >= 0);
});

test("formatMarketResult: blocco Danilov", () => {
  const c = capsuleFromCandidate(cand(), { now: 1 });
  const r = runTokenMarket([c], ctx());
  const out = formatMarketResult(r);
  assert.ok(out.startsWith("[TOKEN_MARKET]"));
});
