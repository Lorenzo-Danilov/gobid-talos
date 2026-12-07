import { test } from "node:test";
import assert from "node:assert/strict";
import { compileContext } from "../src/gobidgroup/context-window-compiler.js";
import { normalizeCandidate, type ContextCandidate } from "../src/gobidgroup/context-candidate.js";
import type { ContextStoreSnapshot } from "../src/gobidgroup/context-snapshot.js";
import { DEFAULT_POLICY } from "../src/gobidgroup/budget-allocator.js";
import { renderCapsule } from "../src/gobidgroup/expansion-levels.js";
import { renderEvidence, renderHandle } from "../src/gobidgroup/context-pack-render.js";

const NOW = 1_700_000_000_000;

function candidate(id: string, body = "Prova verificata nel file."): ContextCandidate {
  return normalizeCandidate({
    id, domain: "notes", kind: "note", status: "active", trust: "high",
    subject: id, summary: `Nota ${id}`, body, terms: ["parser", id], createdAt: NOW,
  });
}

function snapshot(pool: readonly ContextCandidate[], fillPacket = false): ContextStoreSnapshot {
  return {
    key: "fixture", signature: "fixture", pool,
    packet: (maxChars) => fillPacket ? "Orientamento generico. ".repeat(maxChars).slice(0, maxChars) : "",
    retrieve: () => pool.map((candidate) => ({ candidate, lexScore: 1, graphScore: 0, retrievalScore: 1, viaLink: false })),
  };
}

const BASE = { sessionDir: "unused", scopeId: "fixture", userText: "parser", now: NOW };

test("compiler: una richiesta lunga non consuma il budget separato della memoria", () => {
  const compiled = compileContext({
    ...BASE, snapshot: snapshot([candidate("memoria-necessaria")]), totalTokens: 1_500,
    userText: "parser ".repeat(2_000), goal: "Correggere il parser",
  });
  assert.match(compiled.pack, /memoria-necessaria/);
  assert.ok(compiled.tokensUsed > 0 && compiled.tokensUsed <= 1_500);
});

for (const capsuleMarket of [false, true]) {
  test(`compiler: il report conta solo voci realmente renderizzate (mercato=${capsuleMarket})`, () => {
    const pool = Array.from({ length: 20 }, (_, i) => candidate(`memoria-${String(i).padStart(2, "0")}`));
    const compiled = compileContext({
      ...BASE, snapshot: snapshot(pool, true), totalTokens: 1_500, capsuleMarket,
      thresholds: { high: 0, mid: 0 },
    });
    assert.ok(compiled.report.cleaned.length > 0);
    for (const item of compiled.report.cleaned) {
      assert.ok(compiled.pack.includes(item.id), `${item.id} e' dichiarato incluso ma assente dal prompt`);
      const allocation = compiled.market?.admitted.find((entry) => entry.capsule.header.id === item.id);
      const rendered = allocation && allocation.level !== "drop"
        ? renderCapsule(allocation.capsule, allocation.level)
        : compiled.pack.includes(`[EVIDENCE:${item.id}]`) ? renderEvidence(item) : renderHandle(item);
      assert.ok(compiled.pack.includes(rendered), `il record ${item.id} deve essere integro`);
    }
    assert.ok(compiled.tokensUsed <= 1_500);
    assert.ok(!compiled.report.findings.some((finding) => finding.code === "budget_exceeded"));
  });
}

test("compiler: un handle non vale come prova e il lint misura il testo reso", () => {
  const compiled = compileContext({
    ...BASE, snapshot: snapshot([candidate("solo-handle", "dettaglio ".repeat(10_000))]),
    totalTokens: 3_000, thresholds: { high: 0, mid: 0 },
    policy: { ...DEFAULT_POLICY, evidence: 0, memory: 0.45 },
  });
  assert.match(compiled.pack, /@handle\[solo-handle\]/);
  assert.equal(compiled.metrics.evidenceCoverage, 0);
  assert.ok(!compiled.report.findings.some((finding) => finding.code === "budget_exceeded"));
});

test("compiler: una prova HIGH degradata precede gli handle MID nel budget residuo", () => {
  const critical = { ...candidate("prerequisito-critico"), dependency: true };
  const pool = [...Array.from({ length: 10 }, (_, i) => candidate(`nota-${i}`)), critical];
  const compiled = compileContext({
    ...BASE, snapshot: snapshot(pool), totalTokens: 1_000,
    thresholds: { high: 2.8, mid: 0.5 }, policy: { ...DEFAULT_POLICY, evidence: 0, memory: 0.06 },
  });
  assert.equal(compiled.selected.find((score) => score.candidate.id === critical.id)?.tier, "high");
  assert.match(compiled.pack, /@handle\[prerequisito-critico\]/);
});

test("compiler: un obiettivo lungo non cancella vincoli e prossima azione dalle ancore", () => {
  const compiled = compileContext({
    ...BASE, snapshot: snapshot([]), totalTokens: 3_000,
    goal: "Descrizione estesa del progetto. ".repeat(100),
    constraints: ["Non modificare lo schema pubblico"], nextAction: "Eseguire i test del parser",
  });
  const mission = compiled.pack.split("[CTX:MISSION_ANCHOR]")[1]?.split("[CTX:")[0] ?? "";
  const tail = compiled.pack.split("[CTX:TAIL_ANCHOR]")[1] ?? "";
  assert.match(mission, /Non modificare lo schema pubblico/);
  assert.match(tail, /Non modificare lo schema pubblico/);
  assert.match(tail, /Eseguire i test del parser/);
});

test("compiler: budget zero e budget minimi non producono header o record spezzati", () => {
  for (const totalTokens of [0, 1, 5, 10, 25, 100]) {
    const compiled = compileContext({ ...BASE, totalTokens, snapshot: snapshot([candidate("memoria")]) });
    assert.ok(compiled.tokensUsed <= totalTokens, `${compiled.tokensUsed} > ${totalTokens}`);
    assert.doesNotMatch(compiled.pack, /\[CTX:[^\]\n]*$/);
    assert.equal(compiled.metrics.counts.packTokens, compiled.tokensUsed);
  }
});

test("compiler: la deduplica non perde la versione attiva o prove con body diversi", () => {
  const current = candidate("versione-attiva");
  const old = { ...current, id: "versione-obsoleta", status: "superseded" as const, supersededBy: current.id };
  const distinct = { ...current, id: "altra-prova", body: "Un secondo risultato verificato." };
  const compiled = compileContext({
    ...BASE, snapshot: snapshot([old, current, distinct]), totalTokens: 3_000, thresholds: { high: 0, mid: 0 },
  });
  assert.match(compiled.pack, /\[EVIDENCE:versione-attiva\]/);
  assert.match(compiled.pack, /\[EVIDENCE:altra-prova\]/);
  assert.doesNotMatch(compiled.pack, /versione-obsoleta/);
});

test("compiler: tetto del pack rispettato con policy custom, prefissi pieni e proof chain", () => {
  const decision = { ...candidate("decisione"), kind: "decision" as const, domain: "decisions" as const };
  const pool = [decision, ...Array.from({ length: 8 }, (_, i) => candidate(`nota-${i}`))];
  for (const totalTokens of [0, 50, 100, 500, 1_500, 3_000]) {
    for (const capsuleMarket of [false, true]) {
      for (const policy of [DEFAULT_POLICY, { ...DEFAULT_POLICY, memory: 0 }, { ...DEFAULT_POLICY, evidence: 0 },
        { ...DEFAULT_POLICY, mission: -1, tool: Number.NaN }]) {
        const compiled = compileContext({
          ...BASE, userText: "continua", snapshot: snapshot(pool, true), totalTokens, capsuleMarket, policy,
          goal: "Riprendere il parser", nextAction: "Verificare i test", proofChains: true,
          visionBlock: "Vision ".repeat(1_000), toolBlock: "Output ".repeat(1_000),
        });
        assert.ok(compiled.tokensUsed <= totalTokens, `${compiled.tokensUsed} > ${totalTokens}`);
        assert.ok(compiled.report.ok);
        assert.equal(new Set(compiled.report.cleaned.map((item) => item.id)).size, compiled.report.cleaned.length);
        for (const item of compiled.report.cleaned) assert.ok(compiled.pack.includes(item.id));
      }
    }
  }
});
