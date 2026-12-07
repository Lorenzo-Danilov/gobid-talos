import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  DEV_ZONE_ORDER,
  assembleDevLayout,
  buildDevMissionAnchor,
  buildDevTailAnchor,
  categorizeCandidate,
  categorizeCandidates,
  renderCodeGraph,
  renderDecisions,
  renderFailures,
  renderPatchPlan,
} from "../src/gobidgroup/dev-context-layout.js";
import { normalizeCandidate } from "../src/gobidgroup/context-candidate.js";
import { compileDevContext } from "../src/gobidgroup/dev-context-compiler.js";
import { MemoryStore } from "../src/gobidgroup/memory-store.js";


test("dev mission anchor: missione tecnica, stack, ambito e done", () => {
  const a = buildDevMissionAnchor({
    goal: "Implementare il dev context layout",
    stack: ["TypeScript", "Node"],
    scope: ["src/gobidgroup"],
    done: "tsc + bun test verdi",
  });
  assert.match(a, /@missione\[tecnica\]: "Implementare il dev context layout"/);
  assert.match(a, /@stack\[attivo\]: TypeScript, Node/);
  assert.match(a, /@ambito\[moduli\]: src\/gobidgroup/);
  assert.match(a, /@done\[definizione\]: "tsc \+ bun test verdi"/);
});

test("dev tail anchor: prossima azione e test obbligatori in coda", () => {
  const t = buildDevTailAnchor({
    goal: "Finire il layout",
    constraints: ["zero dipendenze runtime"],
    activeDecisions: ["modulo puro"],
    nextAction: "scrivere i test",
    requiredTests: ["bun test", "tsc --noEmit"],
    recallPolicy: true,
  });
  assert.match(t, /@azione\[adesso\]: "scrivere i test"/);
  assert.match(t, /@test\[obbligatori\]: "bun test", "tsc --noEmit"/);
  assert.match(t, /@vincoli\[ricorda\]: "zero dipendenze runtime"/);
  assert.match(t, /@decisioni\[attive\]: "modulo puro"/);
  assert.match(t, /NON dichiarare finito finche'/);
});


test("categorizeCandidate: decisione, errore/test, patch, code graph, evidence", () => {
  const decision = normalizeCandidate({ id: "D1", kind: "decision", domain: "decisions", summary: "usare PKCE" });
  const failure = normalizeCandidate({ id: "F1", kind: "event", domain: "system", summary: "test login failed", terms: ["test", "fail"] });
  const patch = normalizeCandidate({ id: "P1", kind: "task", domain: "plan", summary: "applicare patch al parser", terms: ["patch"] });
  const symbol = normalizeCandidate({ id: "C1", kind: "file", domain: "files", subject: "src/auth.ts", summary: "funzione login" });
  const generic = normalizeCandidate({ id: "G1", kind: "note", domain: "notes", summary: "appunto generico" });

  assert.equal(categorizeCandidate(decision), "decisions");
  assert.equal(categorizeCandidate(failure), "failures");
  assert.equal(categorizeCandidate(patch), "patchplan");
  assert.equal(categorizeCandidate(symbol), "codegraph");
  assert.equal(categorizeCandidate(generic), "evidence");
});

test("categorizeCandidates: raggruppa preservando l'ordine", () => {
  const cands = [
    normalizeCandidate({ id: "D1", kind: "decision", domain: "decisions", summary: "scelta arch" }),
    normalizeCandidate({ id: "F1", kind: "event", summary: "assertion error", terms: ["error"] }),
    normalizeCandidate({ id: "F2", kind: "event", summary: "test regression", terms: ["test"] }),
  ];
  const b = categorizeCandidates(cands);
  assert.equal(b.decisions.length, 1);
  assert.equal(b.failures.length, 2);
  assert.equal(b.failures[0]?.id, "F1");
  assert.equal(b.failures[1]?.id, "F2");
});


test("render: decisioni, code graph, failures e patch plan in notazione Danilov", () => {
  const d = renderDecisions([normalizeCandidate({ id: "D1", kind: "decision", summary: "no dipendenze" })]);
  assert.match(d, /@decisione\[D1\]: "no dipendenze"/);

  const cg = renderCodeGraph([normalizeCandidate({ id: "C1", kind: "file", subject: "a.ts", summary: "modulo a" })]);
  assert.match(cg, /@nodo\[C1\]: file, "modulo a"/);

  const f = renderFailures([normalizeCandidate({ id: "F1", kind: "event", summary: "boom", body: "stacktrace qui" })]);
  assert.match(f, /@failure\[F1\]: "boom", dettaglio="stacktrace qui"/);

  const p = renderPatchPlan([
    normalizeCandidate({ id: "P1", kind: "task", summary: "passo uno" }),
    normalizeCandidate({ id: "P2", kind: "task", summary: "passo due" }),
  ]);
  assert.match(p, /@passo\[1\]: id=P1/);
  assert.match(p, /@passo\[2\]: id=P2/);
});

test("render*: blocchi vuoti su lista vuota", () => {
  assert.equal(renderDecisions([]), "");
  assert.equal(renderCodeGraph([]), "");
  assert.equal(renderFailures([]), "");
  assert.equal(renderPatchPlan([]), "");
});


test("assembleDevLayout: ordine zone dev, salta le vuote", () => {
  const out = assembleDevLayout({
    mission: "MISSIONE",
    codegraph: "GRAFO",
    failures: "ERRORI",
    user: "RICHIESTA",
    tail: "TAIL",
  });
  assert.match(out, /\[DEV:MISSION_TECNICA\]\nMISSIONE/);
  assert.match(out, /\[DEV:CODE_GRAPH_CALDO\]\nGRAFO/);
  assert.match(out, /\[DEV:TAIL_ANCHOR\]\nTAIL/);
  const iMission = out.indexOf("MISSION_TECNICA");
  const iGraph = out.indexOf("CODE_GRAPH");
  const iFail = out.indexOf("ERRORI_E_TEST");
  const iUser = out.indexOf("USER_TURN");
  const iTail = out.indexOf("TAIL_ANCHOR");
  assert.ok(iMission < iGraph && iGraph < iFail && iFail < iUser && iUser < iTail);
  assert.equal(out.includes("DECISIONI_ARCHITETTURALI"), false);
});

test("DEV_ZONE_ORDER: mission/constraints/decisions in testa, user/tail in coda", () => {
  assert.equal(DEV_ZONE_ORDER[0], "system");
  assert.equal(DEV_ZONE_ORDER[1], "mission");
  assert.equal(DEV_ZONE_ORDER[DEV_ZONE_ORDER.length - 1], "tail");
  assert.equal(DEV_ZONE_ORDER[DEV_ZONE_ORDER.length - 2], "user");
});


test("compileDevContext: pack deterministico con zone dev e anchor tecnici", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-devctx-"));
  const store = MemoryStore.open(dir, "s1");
  store.append({ domain: "decisions", type: "decision.made", subject: "arch", summary: "modulo puro senza dipendenze", body: "", terms: ["modulo", "puro"] });
  store.append({ domain: "system", type: "test.failed", subject: "auth", summary: "test login fallito", body: "AssertionError: expected 200", terms: ["test", "fail", "login"] });
  store.append({ domain: "files", type: "file.opened", subject: "src/auth.ts", summary: "funzione login del modulo auth", body: "", terms: ["login", "auth"] });

  const r1 = compileDevContext({
    sessionDir: dir,
    scopeId: "s1",
    userText: "sistemare il login fallito in auth",
    goal: "fix login",
    stack: ["TypeScript"],
    done: "bun test verde",
    constraints: ["zero dipendenze runtime"],
    nextAction: "leggere src/auth.ts",
    requiredTests: ["bun test"],
    now: 1_000_000,
  });

  assert.match(r1.pack, /\[DEV:MISSION_TECNICA\]/);
  assert.match(r1.pack, /\[DEV:VINCOLI_NON_NEGOZIABILI\]/);
  assert.match(r1.pack, /@vincolo\[1\]: "zero dipendenze runtime"/);
  assert.match(r1.pack, /\[DEV:TAIL_ANCHOR\]/);
  assert.match(r1.pack, /@test\[obbligatori\]: "bun test"/);
  assert.ok(r1.tokensUsed > 0);

  const r2 = compileDevContext({
    sessionDir: dir,
    scopeId: "s1",
    userText: "sistemare il login fallito in auth",
    goal: "fix login",
    stack: ["TypeScript"],
    done: "bun test verde",
    constraints: ["zero dipendenze runtime"],
    nextAction: "leggere src/auth.ts",
    requiredTests: ["bun test"],
    now: 1_000_000,
  });
  assert.equal(r1.pack, r2.pack);
});
