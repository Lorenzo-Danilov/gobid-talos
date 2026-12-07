import { test } from "node:test";
import assert from "node:assert/strict";
import {
  objectiveRevisionEnabled,
  objectiveRevisionRounds,
  objectiveRevisionThreshold,
  residualsFromRequirements,
  decideObjective,
  decideFromCouncil,
  fromCouncilVerdict,
  buildReopenSteer,
  objectiveDecisionSummary,
  parseDecision,
  type RequirementChecklistLike,
} from "../src/gobidgroup/objective-revision.js";

const checklist: RequirementChecklistLike = {
  goal: "app TODO",
  requirements: [
    { id: "R1", text: "autenticazione utenti", priority: "must", criteria: [{ id: "c1", text: "login/logout" }] },
    { id: "R2", text: "persistenza su DB", priority: "must" },
    { id: "R3", text: "tema scuro", priority: "could" },
  ],
};

test("flag: enabled di default, off via env; rounds e soglia", () => {
  assert.equal(objectiveRevisionEnabled({} as NodeJS.ProcessEnv), true);
  assert.equal(objectiveRevisionEnabled({ TALOS_OBJECTIVE_REVISION: "off" } as NodeJS.ProcessEnv), false);
  assert.equal(objectiveRevisionRounds({} as NodeJS.ProcessEnv), 2);
  assert.equal(objectiveRevisionRounds({ TALOS_OBJECTIVE_REVISION_ROUNDS: "5" } as NodeJS.ProcessEnv), 5);
  assert.equal(objectiveRevisionThreshold({} as NodeJS.ProcessEnv), 0.8);
  assert.equal(objectiveRevisionThreshold({ TALOS_OBJECTIVE_REVISION_THRESHOLD: "0.6" } as NodeJS.ProcessEnv), 0.6);
});

test("residualsFromRequirements: arricchisce con priorita' e criteri, dedup", () => {
  const res = residualsFromRequirements(["R1", "autenticazione utenti", "R3"], checklist);
  assert.equal(res.length, 2);
  const auth = res.find((r) => r.requirementId === "R1");
  assert.ok(auth);
  assert.equal(auth!.priority, "must");
  assert.match(auth!.text, /criteri: login\/logout/);
  const dark = res.find((r) => r.requirementId === "R3");
  assert.equal(dark!.priority, "could");
});

test("residualsFromRequirements: unmet sconosciuto -> testo grezzo, priorita' must", () => {
  const res = residualsFromRequirements(["esporta in PDF"], checklist);
  assert.equal(res.length, 1);
  assert.equal(res[0]!.text, "esporta in PDF");
  assert.equal(res[0]!.priority, "must");
  assert.equal(res[0]!.requirementId, undefined);
});

test("decideObjective: residuo MUST -> riapri anche se complete=true", () => {
  const d = decideObjective({
    verdict: { complete: true, unmetRequirements: ["R2"] },
    checklist,
  });
  assert.equal(d.complete, false);
  assert.equal(d.reopen, true);
  assert.equal(d.residuals.length, 1);
  assert.equal(d.residuals[0]!.requirementId, "R2");
});

test("decideObjective: complete=true senza residui -> chiudi", () => {
  const d = decideObjective({ verdict: { complete: true, unmetRequirements: [] }, checklist });
  assert.equal(d.complete, true);
  assert.equal(d.reopen, false);
  assert.equal(d.residuals.length, 0);
});

test("decideObjective: score sopra soglia, nessun must -> chiudi", () => {
  const d = decideObjective({ verdict: { score: 90, unmetRequirements: ["R3"] }, checklist, threshold: 0.8 });
  assert.equal(d.complete, true);
});

test("decideObjective: residui non-must e score basso -> riapri con quelli", () => {
  const d = decideObjective({ verdict: { score: 50, unmetRequirements: ["R3"] }, checklist, threshold: 0.8 });
  assert.equal(d.complete, false);
  assert.equal(d.residuals.length, 1);
  assert.equal(d.residuals[0]!.priority, "could");
});

test("decideObjective: nessun segnale -> unknown, non falso completamento", () => {
  const d = decideObjective({ verdict: {}, checklist });
  assert.equal(d.complete, false);
  assert.equal(d.reopen, false);
  assert.equal(d.uncertain, true);
});

test("fromCouncilVerdict: mappa il verdetto reale (approved/completion/gaps/dissent)", () => {
  const like = fromCouncilVerdict({
    completion: 65,
    approved: false,
    gaps: ["R2", "manca validazione input"],
    dissent: ["dubbio su scalabilita'"],
    summary: "quasi pronto",
  });
  assert.equal(like.complete, false);
  assert.equal(like.score, 65);
  assert.deepEqual([...like.unmetRequirements!].sort(), ["R2", "dubbio su scalabilita'", "manca validazione input"].sort());
  assert.deepEqual(like.concerns, ["dubbio su scalabilita'"]);
  assert.equal(like.summary, "quasi pronto");
});

test("decideFromCouncil: verdetto reale con gap MUST -> riapri", () => {
  const d = decideFromCouncil({
    verdict: { completion: 70, approved: true, gaps: ["R2"], dissent: [] },
    checklist,
  });
  assert.equal(d.reopen, true);
  assert.ok(d.residuals.some((r) => r.requirementId === "R2"));
});

test("buildReopenSteer: notazione Danilov coi residui e priorita'", () => {
  const d = decideObjective({ verdict: { complete: false, unmetRequirements: ["R1", "R2"] }, checklist });
  const s = buildReopenSteer("app TODO", d);
  assert.match(s, /INDICE/);
  assert.match(s, /DEFINIZIONI/);
  assert.match(s, /REVISIONE_OBIETTIVO/);
  assert.match(s, /autenticazione utenti/);
  assert.match(s, /persistenza su DB/);
  assert.match(s, /\[must\]/);
});

test("objectiveDecisionSummary: una riga descrittiva", () => {
  const open = decideObjective({ verdict: { unmetRequirements: ["R1"] }, checklist });
  assert.match(objectiveDecisionSummary(open), /riapri/);
  const done = decideObjective({ verdict: { complete: true } });
  assert.match(objectiveDecisionSummary(done), /completo/);
});

test("parseDecision: JSON valido, testo non-JSON resta unknown", () => {
  const ok = parseDecision('{"complete": false, "residuals": [{"text":"aggiungi test","priority":"must"}]}');
  assert.equal(ok.reopen, true);
  assert.equal(ok.residuals[0]!.priority, "must");
  const empty = parseDecision('{"complete": true, "residuals": []}');
  assert.equal(empty.complete, true);
  const garbage = parseDecision("non e' json");
  assert.equal(garbage.complete, false);
  assert.equal(garbage.uncertain, true);
});
