import { test } from "node:test";
import assert from "node:assert/strict";
import {
  selfImproveEnabled,
  selfImproveRounds,
  selfImproveThreshold,
  selfImproveMaxProposals,
  selfImproveOptions,
  aggregateProposals,
  visionToText,
  normalizeProposal,
  parseProposals,
  parseReport,
  runSelfImprove,
  buildSelfImproveSteer,
  selfImproveSummary,
  formatSelfImproveReport,
  fromVision,
  type ImprovementVision,
  type ImprovementProposal,
} from "../src/gobidgroup/self-improve.js";

const vision: ImprovementVision = {
  id: "v1",
  title: "Editor collaborativo",
  finalGoal: "Editor di testo collaborativo in tempo reale",
  value: { statement: "team che scrivono insieme senza conflitti", metrics: ["latenza < 50ms"] },
  features: [
    { id: "F1", title: "edit concorrente", priority: "must", description: "CRDT" },
    { id: "F2", title: "presence cursori", priority: "should" },
    { id: "F3", title: "tema scuro", priority: "could", done: true },
  ],
  readinessCriteria: [
    { id: "C1", text: "due utenti editano senza perdere battute" },
    { id: "C2", text: "riconnessione automatica", met: false },
  ],
};


test("flag: opt-in (default OFF), on via env; rounds/soglia/max", () => {
  assert.equal(selfImproveEnabled({} as NodeJS.ProcessEnv), false);
  assert.equal(selfImproveEnabled({ TALOS_SELF_IMPROVE: "1" } as NodeJS.ProcessEnv), true);
  assert.equal(selfImproveEnabled({ TALOS_SELF_IMPROVE: "on" } as NodeJS.ProcessEnv), true);
  assert.equal(selfImproveEnabled({ TALOS_SELF_IMPROVE: "no" } as NodeJS.ProcessEnv), false);
  assert.equal(selfImproveRounds({} as NodeJS.ProcessEnv), 2);
  assert.equal(selfImproveRounds({ TALOS_SELF_IMPROVE_ROUNDS: "4" } as NodeJS.ProcessEnv), 4);
  assert.equal(selfImproveThreshold({} as NodeJS.ProcessEnv), 85);
  assert.equal(selfImproveThreshold({ TALOS_SELF_IMPROVE_THRESHOLD: "70" } as NodeJS.ProcessEnv), 70);
  assert.equal(selfImproveThreshold({ TALOS_SELF_IMPROVE_THRESHOLD: "999" } as NodeJS.ProcessEnv), 85);
  assert.equal(selfImproveMaxProposals({} as NodeJS.ProcessEnv), 8);
  assert.equal(selfImproveMaxProposals({ TALOS_SELF_IMPROVE_MAX: "3" } as NodeJS.ProcessEnv), 3);
});

test("selfImproveOptions: aggrega i flag", () => {
  const o = selfImproveOptions({ TALOS_SELF_IMPROVE: "true", TALOS_SELF_IMPROVE_THRESHOLD: "60" } as NodeJS.ProcessEnv);
  assert.equal(o.enabled, true);
  assert.equal(o.threshold, 60);
  assert.equal(o.rounds, 2);
  assert.equal(o.maxProposals, 8);
});


test("visionToText: ricompone dai campi duck-typed", () => {
  const t = visionToText(vision);
  assert.match(t, /OBIETTIVO FINALE: Editor di testo collaborativo/);
  assert.match(t, /VALORE: team che scrivono/);
  assert.match(t, /METRICHE: latenza < 50ms/);
  assert.match(t, /\[must\] edit concorrente/);
  assert.match(t, /CRITERI DI PRONTO:/);
  assert.match(t, /riconnessione automatica/);
});

test("visionToText: preferisce summary se presente", () => {
  const t = visionToText({ ...vision, summary: "SINTESI PRONTA" });
  assert.equal(t, "SINTESI PRONTA");
});

test("visionToText: stringa grezza e valore stringa", () => {
  assert.equal(visionToText("  vision   libera  "), "vision libera");
  assert.match(visionToText({ finalGoal: "x", value: "beneficio" }), /VALORE: beneficio/);
});

test("visionToText: vision assente -> stringa vuota", () => {
  assert.equal(visionToText(undefined), "");
  assert.equal(visionToText({}), "");
});


test("normalizeProposal: normalizza priorita'/categoria/effort, deriva impatto", () => {
  const p = normalizeProposal({ text: "  aggiungi CRDT  ", priority: "high", category: "functionality", effort: "l" });
  assert.ok(p);
  assert.equal(p!.text, "aggiungi CRDT");
  assert.equal(p!.priority, "must");
  assert.equal(p!.category, "feature");
  assert.equal(p!.effort, "large");
  assert.equal(p!.impact, 90);
});

test("normalizeProposal: testo vuoto -> null; impatto esplicito clampato", () => {
  assert.equal(normalizeProposal({ text: "" }), null);
  assert.equal(normalizeProposal({}), null);
  const p = normalizeProposal({ text: "x", impact: 250 });
  assert.equal(p!.impact, 100);
});

test("normalizeProposal: default prudenti (priority should, category feature)", () => {
  const p = normalizeProposal({ text: "qualcosa" });
  assert.equal(p!.priority, "should");
  assert.equal(p!.category, "feature");
  assert.equal(p!.impact, 60);
});


test("parseProposals: estrae e normalizza, scarta vuote", () => {
  const list = parseProposals('{"proposals":[{"text":"a","priority":"must"},{"text":""},{"text":"b","priority":"low"}]}');
  assert.equal(list.length, 2);
  assert.equal(list[0]!.priority, "must");
  assert.equal(list[1]!.priority, "could");
});

test("parseProposals: JSON assente -> vuoto", () => {
  assert.deepEqual(parseProposals("non json"), []);
});

test("parseReport: alignment + proposte ordinate e gating", () => {
  const r = parseReport(
    '{"alignment": 40, "proposals":[{"text":"could x","priority":"could","impact":20},{"text":"must y","priority":"must","impact":95}]}',
  );
  assert.equal(r.alignment, 40);
  assert.equal(r.atVision, false);
  assert.equal(r.proposals[0]!.priority, "must");
  assert.equal(r.fallback, false);
});

test("parseReport: una risposta illeggibile o senza valutazione non passa mai per allineata", () => {
  for (const text of ["garbage", "{rotto}", "{}", '{"error":"overloaded"}', '{"alignment":null,"proposals":[]}']) {
    const r = parseReport(text);
    assert.equal(r.fallback, true, text);
    assert.equal(r.atVision, false, text);
    assert.equal(r.proposals.length, 0, text);
    assert.match(formatSelfImproveReport(r), /non verificato/, text);
    assert.doesNotMatch(selfImproveSummary(r), /\d+\/100/, text);
  }
  assert.equal(parseReport('{"alignment":0,"proposals":[]}').fallback, false);
});

test("runSelfImprove: errore, rifiuto, troncamento ed eccezione del provider restano non verificati con il motivo", async () => {
  const run = (complete: () => Promise<unknown>) => runSelfImprove({
    harness: { config: { model: "fixture/m", maxTokens: 100 }, session: { id: "s" },
      providers: { resolve: () => ({ modelId: "m", provider: { complete } }) } } as never,
    vision: "Una Vision", evidence: "lavoro", signal: new AbortController().signal,
  });
  const turn = (extra: object) => async () => ({ text: '{"alignment":99,"proposals":[]}', toolCalls: [], stopReason: "end", ...extra });
  assert.equal((await run(turn({}))).alignment, 99);
  for (const [complete, reason] of [
    [turn({ stopReason: "error", text: "HTTP 529 overloaded" }), /529/],
    [turn({ refusal: { category: "x" } }), /rifiutato/],
    [turn({ stopReason: "max_tokens" }), /troncata/],
    [async () => { throw new Error("rete assente"); }, /rete assente/],
  ] as const) {
    const report = await run(complete);
    assert.equal(report.fallback, true);
    assert.equal(report.atVision, false);
    assert.match(report.reason ?? "", reason);
  }
});


const props: ImprovementProposal[] = [
  { text: "rifinitura tema", category: "ux", priority: "could", impact: 10 },
  { text: "implementa CRDT", category: "feature", priority: "must", impact: 95 },
  { text: "aggiungi presence", category: "feature", priority: "should", impact: 60 },
  { text: "rifinitura tema", category: "ux", priority: "could", impact: 10 },
];

test("aggregateProposals: ordina must>should>could poi impatto, dedup", () => {
  const r = aggregateProposals({ proposals: props, alignment: 50 });
  assert.equal(r.proposals.length, 3);
  assert.equal(r.proposals[0]!.priority, "must");
  assert.equal(r.proposals[1]!.priority, "should");
  assert.equal(r.proposals[2]!.priority, "could");
  assert.equal(r.atVision, false);
});

test("aggregateProposals: nessun must e allineamento alto -> atVision", () => {
  const r = aggregateProposals({
    proposals: [{ text: "rifinitura", category: "ux", priority: "could", impact: 5 }],
    alignment: 90,
    threshold: 85,
  });
  assert.equal(r.atVision, true);
});

test("aggregateProposals: nessun must ma allineamento sotto soglia -> non atVision", () => {
  const r = aggregateProposals({
    proposals: [{ text: "rifinitura", category: "ux", priority: "should", impact: 50 }],
    alignment: 70,
    threshold: 85,
  });
  assert.equal(r.atVision, false);
});

test("aggregateProposals: rispetta maxProposals", () => {
  const many: ImprovementProposal[] = Array.from({ length: 12 }, (_, i) => ({
    text: `prop ${i}`,
    category: "feature",
    priority: "should",
    impact: i,
  }));
  const r = aggregateProposals({ proposals: many, alignment: 50, maxProposals: 5 });
  assert.equal(r.proposals.length, 5);
});

test("aggregateProposals: allineamento derivato se assente", () => {
  const r = aggregateProposals({ proposals: [{ text: "x", category: "feature", priority: "must", impact: 100 }] });
  assert.ok(r.alignment < 100);
  const empty = aggregateProposals({ proposals: [] });
  assert.equal(empty.alignment, 100);
  assert.equal(empty.atVision, true);
});


test("buildSelfImproveSteer: notazione Danilov con proposte e allineamento", () => {
  const r = aggregateProposals({ proposals: props, alignment: 45 });
  const s = buildSelfImproveSteer("Editor collaborativo", r);
  assert.match(s, /INDICE/);
  assert.match(s, /DEFINIZIONI/);
  assert.match(s, /AUTO_MIGLIORAMENTO/);
  assert.match(s, /45\/100/);
  assert.match(s, /implementa CRDT/);
  assert.match(s, /\[must\/feature\]/);
});

test("selfImproveSummary / formatSelfImproveReport: una riga e dettaglio", () => {
  const r = aggregateProposals({ proposals: props, alignment: 45 });
  assert.match(selfImproveSummary(r), /auto-miglioramento/);
  const f = formatSelfImproveReport(r);
  assert.match(f, /Allineamento 45\/100/);
  assert.match(f, /implementa CRDT/);
  const atV = aggregateProposals({ proposals: [], alignment: 100 });
  assert.match(formatSelfImproveReport(atV), /Allineato alla Vision/);
});


test("fromVision: una Vision reale e' gia' VisionLike; summary opzionale", () => {
  const v = fromVision(vision);
  assert.equal(v.finalGoal, vision.finalGoal);
  const withSummary = fromVision(vision, "SINTESI");
  assert.equal(withSummary.summary, "SINTESI");
  assert.equal(visionToText(withSummary), "SINTESI");
});
