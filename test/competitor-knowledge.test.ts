import { test } from "node:test";
import assert from "node:assert/strict";
import { KnowledgeBase, knowledgeBase } from "../src/gobidgroup/competitor-knowledge.js";
import type { BestPractice, Competitor } from "../src/gobidgroup/competitor-knowledge.js";

test("knowledge base: query per dominio, concorrente, categoria", () => {
  const kb = KnowledgeBase.default();

  const authComp = kb.competitorsByDomain("auth").map((c) => c.id);
  assert.ok(authComp.includes("auth0"));
  assert.ok(authComp.includes("clerk"));

  assert.equal(kb.competitor("Stripe")?.name, "Stripe");
  assert.equal(kb.competitor("inesistente"), undefined);

  const authPractices = kb.practicesByDomain("auth").map((p) => p.id);
  assert.ok(authPractices.includes("auth.oauth2"));
  assert.ok(authPractices.includes("testing.automated"), "le trasversali (*) si applicano a ogni dominio");

  const billing = kb.practicesByCategory("billing").map((p) => p.id);
  assert.ok(billing.includes("billing.subscriptions"));

  assert.ok(kb.domains().includes("auth"));
  assert.ok(!kb.domains().includes("*"), "il dominio jolly non e' elencato");
});

test("knowledge base: standard di mercato aggregato", () => {
  const std = knowledgeBase.marketStandard("billing");
  assert.equal(std.domain, "billing");
  assert.ok(std.practices.some((p) => p.id === "billing.idempotency"));
  assert.ok(std.competitors.some((c) => c.id === "stripe"));
});

test("compareToMarket: output completo -> score alto, nessun gap critico", () => {
  const kb = KnowledgeBase.default();
  const features = [
    "auth.oauth2", "auth.mfa", "auth.sessions", "auth.rbac",
    "security.token-rotation", "testing.automated", "docs.api-reference",
  ];
  const v = kb.compareToMarket("auth", features);
  assert.equal(v.domain, "auth");
  assert.ok(v.score >= 90, `score atteso alto, ottenuto ${v.score}`);
  const mustGaps = v.gaps.filter((g) => g.importance === "must");
  assert.equal(mustGaps.length, 0, "nessun must mancante");
});

test("compareToMarket: output vuoto -> score 0 e gap ordinati per importanza", () => {
  const kb = KnowledgeBase.default();
  const v = kb.compareToMarket("auth", []);
  assert.equal(v.score, 0);
  assert.ok(v.gaps.length > 0);
  const firstImportance = v.gaps[0]!.importance;
  assert.equal(firstImportance, "must");
  const rank: Record<string, number> = { must: 0, should: 1, nice: 2 };
  for (let i = 1; i < v.gaps.length; i++) {
    assert.ok(rank[v.gaps[i]!.importance]! >= rank[v.gaps[i - 1]!.importance]!);
  }
});

test("compareToMarket: match per id, titolo ed extra", () => {
  const kb = KnowledgeBase.default();
  const v = kb.compareToMarket("billing", [
    "billing.subscriptions",
    "Webhook affidabili",
    "feature-proprietaria-x",
  ]);
  assert.ok(v.met.some((p) => p.id === "billing.subscriptions"));
  assert.ok(v.met.some((p) => p.id === "billing.webhooks"));
  assert.ok(v.extras.includes("feature-proprietaria-x"));
  assert.ok(v.summary.includes("@confronto[billing]"));
});

test("compareToMarket: dominio sconosciuto -> solo trasversali, score su quelle", () => {
  const kb = KnowledgeBase.default();
  const v = kb.compareToMarket("dominio-ignoto", ["testing.automated"]);
  assert.ok(v.met.some((p) => p.id === "testing.automated"));
  assert.ok(v.score > 0);
});

test("knowledge base: dataset custom iniettabile", () => {
  const competitors: Competitor[] = [
    { id: "acme", name: "Acme", domain: "widgets", summary: "x", features: ["w.spin"] },
  ];
  const practices: BestPractice[] = [
    { id: "w.spin", title: "Spin", category: "ui", domain: "widgets", importance: "must", expectation: "gira" },
  ];
  const kb = new KnowledgeBase({ competitors, practices });
  assert.equal(kb.allCompetitors().length, 1);
  const v = kb.compareToMarket("widgets", ["w.spin"]);
  assert.equal(v.score, 100);
});

import { builtinTools, DEFERRED_TOOLS } from "../src/tools/builtin.js";
import type { ToolContext } from "../src/core/types.js";

function ctx(): ToolContext {
  return {
    cwd: process.cwd(),
    signal: new AbortController().signal,
    confirm: async () => true,
  };
}

test("tool market_compare: registrato come deferred", () => {
  const tool = builtinTools.find((t) => t.name === "market_compare");
  assert.ok(tool, "market_compare deve essere fra i builtin");
  assert.ok(DEFERRED_TOOLS.has("market_compare"), "deve essere deferred (fuori dal system prompt)");
});

test("tool market_compare: elenca domini senza argomenti", async () => {
  const tool = builtinTools.find((t) => t.name === "market_compare")!;
  const out = await tool.handler({}, ctx());
  assert.ok(out.includes("domini coperti"));
  assert.ok(out.includes("auth"));
});

test("tool market_compare: confronto ritorna sintesi con score", async () => {
  const tool = builtinTools.find((t) => t.name === "market_compare")!;
  const out = await tool.handler({ domain: "auth", features: ["auth.oauth2"] }, ctx());
  assert.ok(out.includes("@confronto[auth]"));
  assert.ok(/score=\d+/.test(out));
});

test("tool market_compare: standard del dominio senza features", async () => {
  const tool = builtinTools.find((t) => t.name === "market_compare")!;
  const out = await tool.handler({ domain: "billing" }, ctx());
  assert.ok(out.includes("@standard[billing]"));
  assert.ok(out.includes("concorrente stripe"));
});
