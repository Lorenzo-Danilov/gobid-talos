import { test } from "node:test";
import assert from "node:assert/strict";
import {
  isContinuationRequest,
  buildProofChain,
  renderProofChain,
  renderProofChains,
} from "../src/gobidgroup/proof-chains.js";
import { normalizeCandidate, type ContextCandidate } from "../src/gobidgroup/context-candidate.js";

function cand(over: Partial<ContextCandidate> = {}): ContextCandidate {
  return normalizeCandidate({
    id: over.id ?? "X",
    kind: over.kind ?? "event",
    domain: over.domain ?? "system",
    subject: over.subject ?? "s",
    summary: over.summary ?? "sommario",
    body: over.body ?? "corpo.",
    terms: over.terms ?? [],
    createdAt: over.createdAt ?? 1,
    trust: over.trust ?? "medium",
    status: over.status ?? "active",
    supersededBy: over.supersededBy ?? null,
    links: over.links ?? [],
    dependency: over.dependency ?? false,
    scopeId: over.scopeId ?? null,
  });
}

test("isContinuationRequest: riconosce continua/riprendi/migliora", () => {
  assert.equal(isContinuationRequest("continua il lavoro di prima"), true);
  assert.equal(isContinuationRequest("riprendi da dove eravamo"), true);
  assert.equal(isContinuationRequest("migliora la dashboard"), true);
  assert.equal(isContinuationRequest("come avevamo deciso"), true);
  assert.equal(isContinuationRequest("crea un nuovo file da zero"), false);
});

test("buildProofChain: costruisce goal->decision->reason->asset->state->next", () => {
  const cands = [
    cand({ id: "D31", kind: "decision", summary: "rifare la pagina da zero", body: "Il layout era piatto. Va rifatto.", links: ["A18", "master/T03"], createdAt: 100 }),
    cand({ id: "A18", kind: "asset", summary: "dashboard CRM migliorata", createdAt: 200 }),
    cand({ id: "master/T03", kind: "task", summary: "review UI", createdAt: 300 }),
  ];
  const chain = buildProofChain(cands, { goal: "CRM corsi professionale", nextAction: "iterare grafica" });
  assert.ok(chain);
  const roles = chain!.links.map((l) => l.role);
  assert.ok(roles.includes("goal"));
  assert.ok(roles.includes("decision"));
  assert.ok(roles.includes("asset"));
  assert.ok(roles.includes("state"));
  assert.ok(roles.includes("next"));
});

test("buildProofChain: null se troppo poco materiale", () => {
  assert.equal(buildProofChain([], {}), null);
  assert.equal(buildProofChain([cand({ kind: "note" })], {}), null);
});

test("buildProofChain: ignora decisioni non attive", () => {
  const cands = [
    cand({ id: "D1", kind: "decision", status: "superseded", supersededBy: "D2", summary: "vecchia" }),
    cand({ id: "A1", kind: "asset", summary: "asset" }),
  ];
  const chain = buildProofChain(cands, { goal: "g" });
  assert.equal(chain, null);
});

test("renderProofChain: formato [PROOF_CHAIN:id]", () => {
  const chain = buildProofChain(
    [cand({ id: "D31", kind: "decision", summary: "rifare" })],
    { goal: "CRM", nextAction: "iterare" },
  );
  const out = renderProofChain(chain!);
  assert.ok(out.startsWith("[PROOF_CHAIN:"));
  assert.ok(out.includes("goal ="));
  assert.ok(out.includes("next_action ="));
});

test("buildProofChain: deterministico", () => {
  const cands = [cand({ id: "D1", kind: "decision", links: ["A1"], createdAt: 1 }), cand({ id: "A1", kind: "asset", createdAt: 2 })];
  const a = buildProofChain(cands, { goal: "g" });
  const b = buildProofChain([...cands].reverse(), { goal: "g" });
  assert.deepEqual(a, b);
});

test("renderProofChains: piu' catene", () => {
  const chain = buildProofChain([cand({ id: "D1", kind: "decision", links: ["A1"] }), cand({ id: "A1", kind: "asset" })], { goal: "g" });
  const out = renderProofChains([chain!, chain!]);
  assert.equal(out.split("[PROOF_CHAIN:").length - 1, 2);
});

test("buildProofChain: non inventa causalita' per recency", () => {
  const cands = [
    cand({ id: "D1", kind: "decision", links: ["A-linked", "T-linked"], createdAt: 10 }),
    cand({ id: "A-linked", kind: "asset", summary: "asset collegato", createdAt: 1 }),
    cand({ id: "T-linked", kind: "task", summary: "task collegato", createdAt: 2 }),
    cand({ id: "A-new", kind: "asset", summary: "asset recente ma estraneo", createdAt: 1_000 }),
    cand({ id: "T-new", kind: "task", summary: "task recente ma estraneo", createdAt: 2_000 }),
  ];

  const chain = buildProofChain(cands, { goal: "g" });
  assert.ok(chain);
  assert.deepEqual(
    chain.links.filter((link) => link.role === "asset" || link.role === "state").map((link) => link.id),
    ["A-linked", "T-linked"],
  );
});

test("buildProofChain: segue link transitivi e gestisce cicli e link pendenti", () => {
  const cands = [
    cand({ id: "D1", kind: "decision", links: ["T1", "missing"] }),
    cand({ id: "T1", kind: "task", links: ["A1", "D1"] }),
    cand({ id: "A1", kind: "asset", links: ["T1"] }),
    cand({ id: "A2", kind: "asset" }),
  ];

  const chain = buildProofChain(cands, { goal: "g" });
  assert.ok(chain);
  assert.equal(chain.links.some((link) => link.id === "A1"), true);
  assert.equal(chain.links.some((link) => link.id === "T1"), true);
  assert.equal(chain.links.some((link) => link.id === "A2"), false);
});
