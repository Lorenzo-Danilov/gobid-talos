import { test } from "node:test";
import assert from "node:assert/strict";
import {
  computeKingdomKpi,
  buildKingdomEvidence,
  kingdomVisionFromGoal,
  decideKingdomGate,
  kingdomKpiThreshold,
  kingdomKpiRounds,
  buildKingdomImproveSteer,
  formatKingdomGate,
  type KingdomGateVerdict,
} from "../src/gobidgroup/kingdom-kpi.js";
import { aggregateProposals, unverifiedReport } from "../src/gobidgroup/self-improve.js";
import type { VassalReport } from "../src/gobidgroup/kingdom.js";

const ok = (slug: string, rooms = 2, summary = "fatto"): VassalReport => ({ slug, ok: true, summary, rooms });
const fail = (slug: string): VassalReport => ({ slug, ok: false, summary: "", rooms: 0, error: "boom" });

test("computeKingdomKpi: tutti ok = executionScore 100", () => {
  const kpi = computeKingdomKpi([ok("a"), ok("b"), ok("c")]);
  assert.equal(kpi.castles, 3);
  assert.equal(kpi.succeeded, 3);
  assert.equal(kpi.failed, 0);
  assert.equal(kpi.rooms, 6);
  assert.equal(kpi.executionScore, 100);
});

test("computeKingdomKpi: un fallito abbassa il punteggio", () => {
  const kpi = computeKingdomKpi([ok("a"), ok("b"), fail("c")]);
  assert.equal(kpi.succeeded, 2);
  assert.equal(kpi.failed, 1);
  assert.equal(kpi.executionScore, 67);
});

test("computeKingdomKpi: conflitto di merge penalizza", () => {
  const reports: VassalReport[] = [
    { slug: "a", ok: true, summary: "x", rooms: 1, branch: "b-a", merge: { ok: true, conflict: false, note: "" } },
    { slug: "b", ok: true, summary: "y", rooms: 1, branch: "b-b", merge: { ok: false, conflict: true, note: "conflict" } },
  ];
  const kpi = computeKingdomKpi(reports);
  assert.equal(kpi.merged, 1);
  assert.equal(kpi.mergeConflicts, 1);
  assert.equal(kpi.executionScore, 75);
});

test("computeKingdomKpi: vassallo vuoto (ok ma senza evidenza) penalizza lieve", () => {
  const reports: VassalReport[] = [ok("a"), { slug: "b", ok: true, summary: "", rooms: 0 }];
  const kpi = computeKingdomKpi(reports);
  assert.equal(kpi.emptyVassals, 1);
  assert.equal(kpi.executionScore, 93);
});

test("computeKingdomKpi: regno vuoto = 100 (niente da fare)", () => {
  const kpi = computeKingdomKpi([]);
  assert.equal(kpi.castles, 0);
  assert.equal(kpi.executionScore, 100);
});

test("buildKingdomEvidence: include KPI, per-castello e indice", () => {
  const reports = [ok("a", 2, "ho fatto A"), fail("b")];
  const kpi = computeKingdomKpi(reports);
  const ev = buildKingdomEvidence({ reports, kpi, roomIndex: "@attivita[a-1]: ..." });
  assert.match(ev, /VERIFICA ATTIVITA/);
  assert.match(ev, /\[a\] ok/);
  assert.match(ev, /\[b\] FALLITO/);
  assert.match(ev, /errore: boom/);
  assert.match(ev, /ATTIVITA ARCHIVIATE/);
});

test("kingdomVisionFromGoal: deriva una Vision col finalGoal", () => {
  const v = kingdomVisionFromGoal("  costruisci una API REST  ");
  assert.equal(v.finalGoal, "costruisci una API REST");
});

test("kingdomKpiThreshold: default 80, override e clamp", () => {
  assert.equal(kingdomKpiThreshold({}), 80);
  assert.equal(kingdomKpiThreshold({ TALOS_KINGDOM_KPI_THRESHOLD: "90" }), 90);
  assert.equal(kingdomKpiThreshold({ TALOS_KINGDOM_KPI_THRESHOLD: "999" }), 80);
  assert.equal(kingdomKpiThreshold({ TALOS_KINGDOM_KPI_THRESHOLD: "x" }), 80);
});

test("kingdomKpiRounds: default 1, 0 ammesso", () => {
  assert.equal(kingdomKpiRounds({}), 1);
  assert.equal(kingdomKpiRounds({ TALOS_KINGDOM_KPI_ROUNDS: "0" }), 0);
  assert.equal(kingdomKpiRounds({ TALOS_KINGDOM_KPI_ROUNDS: "3" }), 3);
  assert.equal(kingdomKpiRounds({ TALOS_KINGDOM_KPI_ROUNDS: "-1" }), 1);
});

test("decideKingdomGate: delivered sse esecuzione sopra soglia E atVision", () => {
  const kpi = computeKingdomKpi([ok("a"), ok("b")]);
  const aligned = aggregateProposals({ proposals: [], alignment: 95, threshold: 85 });
  const v = decideKingdomGate({ kpi, alignment: aligned, executionThreshold: 80 });
  assert.equal(v.delivered, true);
  assert.match(v.reason, /consegnabile/);
});

test("decideKingdomGate: NON delivered se esecuzione sotto soglia", () => {
  const kpi = computeKingdomKpi([ok("a"), fail("b")]);
  const aligned = aggregateProposals({ proposals: [], alignment: 95, threshold: 85 });
  const v = decideKingdomGate({ kpi, alignment: aligned, executionThreshold: 80 });
  assert.equal(v.delivered, false);
  assert.match(v.reason, /rinforzare/);
});

test("decideKingdomGate: NON delivered se restano must verso la Vision", () => {
  const kpi = computeKingdomKpi([ok("a"), ok("b")]);
  const withMust = aggregateProposals({
    proposals: [{ text: "implementa auth", category: "feature", priority: "must", impact: 90 }],
    alignment: 90,
    threshold: 85,
  });
  const v = decideKingdomGate({ kpi, alignment: withMust, executionThreshold: 80 });
  assert.equal(withMust.atVision, false);
  assert.equal(v.delivered, false);
  assert.match(v.reason, /must residui/);
});

test("buildKingdomImproveSteer: contiene KPI, allineamento e proposte", () => {
  const kpi = computeKingdomKpi([ok("a"), fail("b")]);
  const aligned = aggregateProposals({
    proposals: [{ text: "rilavora castello b", category: "robustness", priority: "must", impact: 80 }],
    alignment: 60,
    threshold: 85,
  });
  const verdict: KingdomGateVerdict = decideKingdomGate({ kpi, alignment: aligned, executionThreshold: 80 });
  const steer = buildKingdomImproveSteer("costruisci X", verdict);
  assert.match(steer, /GOBIDGROUP_ATTIVITA_MIGLIORA/);
  assert.match(steer, /kpi\[esecuzione\]/);
  assert.match(steer, /rilavora castello b/);
  assert.match(steer, /gobidgroup_mark/);
});

test("formatKingdomGate: delivered vs da rinforzare", () => {
  const kpiOk = computeKingdomKpi([ok("a")]);
  const aligned = aggregateProposals({ proposals: [], alignment: 95, threshold: 85 });
  const okV = decideKingdomGate({ kpi: kpiOk, alignment: aligned, executionThreshold: 80 });
  assert.match(formatKingdomGate(okV), /consegnabile/);

  const kpiBad = computeKingdomKpi([fail("a")]);
  const badAlign = aggregateProposals({
    proposals: [{ text: "fix", category: "feature", priority: "must", impact: 70 }],
    alignment: 40,
    threshold: 85,
  });
  const badV = decideKingdomGate({ kpi: kpiBad, alignment: badAlign, executionThreshold: 80 });
  assert.match(formatKingdomGate(badV), /rinforzare/);
});

test("formatKingdomGate: una verifica fallita si dichiara e non mostra un punteggio di allineamento", () => {
  const verdict = decideKingdomGate({ kpi: computeKingdomKpi([ok("a")]), alignment: unverifiedReport("errore del provider: 529"), executionThreshold: 80 });
  assert.equal(verdict.delivered, false);
  const text = formatKingdomGate(verdict);
  assert.match(text, /Verifica incompleta.*allineamento non verificato: errore del provider: 529/);
  assert.doesNotMatch(text, /allineamento \d|consegnabile/);
  assert.match(buildKingdomImproveSteer("X", verdict), /@vision\[allineamento\]: non verificato/);
});
