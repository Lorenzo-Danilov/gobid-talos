import { test } from "node:test";
import assert from "node:assert/strict";
import { parseChecklist, buildRequirementsBlock, requirementsSummary } from "../../src/gobidgroup/requirements.js";
import {
  selectEvaluators,
  parseEvaluatorVerdict,
  aggregateVerdicts,
  buildCouncilSteer,
  type EvaluatorVerdict,
} from "../../src/gobidgroup/council.js";
import {
  decideFromCouncil,
  buildReopenSteer,
  objectiveDecisionSummary,
} from "../../src/gobidgroup/objective-revision.js";


const DEV_GOAL =
  "Refactor multi-file del modulo auth: estrarre OAuth in un package dedicato, " +
  "migrare lo schema DB della tabella sessions, correggere il bug di scadenza token, " +
  "mantenere i test verdi.";

const EXTRACTOR_JSON = JSON.stringify({
  requirements: [
    {
      id: "R1",
      text: "Estrarre OAuth in un package dedicato senza rompere gli import",
      priority: "must",
      criteria: [
        { id: "R1.1", text: "il package compila con tsc" },
        { id: "R1.2", text: "nessun import circolare residuo" },
      ],
    },
    {
      id: "R2",
      text: "Migrare lo schema della tabella sessions",
      priority: "must",
      criteria: [{ id: "R2.1", text: "migrazione applicabile e reversibile" }],
    },
    {
      id: "R3",
      text: "Correggere il bug di scadenza token",
      priority: "must",
      criteria: [{ id: "R3.1", text: "test di scadenza token verde" }],
    },
    {
      id: "R4",
      text: "Aggiungere logging strutturato agli eventi auth",
      priority: "could",
      criteria: [{ id: "R4.1", text: "log JSON per login/logout" }],
    },
  ],
});

function evaluatorVerdicts(jsonByAxis: Record<string, string>): EvaluatorVerdict[] {
  const evaluators = selectEvaluators();
  return evaluators.map((ev) => {
    const raw = jsonByAxis[ev.axis];
    assert.ok(raw, `manca JSON per asse ${ev.axis}`);
    const v = parseEvaluatorVerdict(raw, ev);
    assert.ok(v, `parsing fallito per asse ${ev.axis}`);
    return v;
  });
}

test("E2E QA: requirements -> council -> objective-revision RIAPRE su requisiti MUST scoperti", () => {
  const checklist = parseChecklist(DEV_GOAL, EXTRACTOR_JSON);
  assert.equal(checklist.requirements.length, 4);
  const summary = requirementsSummary(checklist);
  assert.equal(summary.must, 3);
  assert.ok(buildRequirementsBlock(checklist).includes("GOBIDGROUP_REQUISITI"));

  const verdicts = evaluatorVerdicts({
    completeness: JSON.stringify({ score: 60, approve: false, rationale: "manca la migrazione DB", gaps: ["Migrare lo schema della tabella sessions"] }),
    correctness: JSON.stringify({ score: 50, approve: false, rationale: "bug token non risolto", gaps: ["Correggere il bug di scadenza token"] }),
    quality: JSON.stringify({ score: 80, approve: true, rationale: "codice pulito", gaps: [] }),
    requirements: JSON.stringify({ score: 55, approve: false, rationale: "R2 e R3 scoperti", gaps: ["Migrare lo schema della tabella sessions", "Correggere il bug di scadenza token"] }),
  });
  const verdict = aggregateVerdicts(verdicts, 75);
  assert.equal(verdict.approved, false);
  assert.ok(verdict.completion < 75);
  assert.ok(verdict.dissent.length >= 2);

  const decision = decideFromCouncil({ verdict, checklist });
  assert.equal(decision.complete, false);
  assert.equal(decision.reopen, true);
  const mustResiduals = decision.residuals.filter((r) => r.priority === "must");
  assert.ok(mustResiduals.length >= 2, `attesi >=2 residui must, trovati ${mustResiduals.length}`);
  assert.ok(decision.residuals.some((r) => /migra/i.test(r.text)));
  assert.ok(decision.residuals.some((r) => /token/i.test(r.text)));

  const steer = buildReopenSteer(DEV_GOAL, decision);
  assert.match(steer, /GOBIDGROUP_REVISIONE_OBIETTIVO/);
  assert.match(steer, /riapri/i);
  assert.match(objectiveDecisionSummary(decision), /riapri/);

  const councilSteer = buildCouncilSteer(DEV_GOAL, verdict);
  assert.match(councilSteer, /GOBIDGROUP_CONCILIO/);
});

test("E2E QA: seconda passata CHIUDE quando il concilio approva tutti i MUST", () => {
  const checklist = parseChecklist(DEV_GOAL, EXTRACTOR_JSON);

  const verdicts = evaluatorVerdicts({
    completeness: JSON.stringify({ score: 92, approve: true, rationale: "tutto consegnato", gaps: [] }),
    correctness: JSON.stringify({ score: 90, approve: true, rationale: "bug risolto, test verdi", gaps: [] }),
    quality: JSON.stringify({ score: 88, approve: true, rationale: "package coeso e testato", gaps: [] }),
    requirements: JSON.stringify({ score: 95, approve: true, rationale: "tutti i requisiti coperti", gaps: [] }),
  });
  const verdict = aggregateVerdicts(verdicts, 75);
  assert.equal(verdict.approved, true);
  assert.ok(verdict.completion >= 75);
  assert.equal(verdict.dissent.length, 0);

  const decision = decideFromCouncil({ verdict, checklist });
  assert.equal(decision.complete, true);
  assert.equal(decision.reopen, false);
  assert.equal(decision.residuals.length, 0);
  assert.match(objectiveDecisionSummary(decision), /completo/);
});

test("E2E QA: requisito COULD scoperto NON riapre (solo i MUST bloccano)", () => {
  const checklist = parseChecklist(DEV_GOAL, EXTRACTOR_JSON);

  const verdicts = evaluatorVerdicts({
    completeness: JSON.stringify({ score: 90, approve: true, rationale: "core consegnato", gaps: [] }),
    correctness: JSON.stringify({ score: 90, approve: true, rationale: "ok", gaps: [] }),
    quality: JSON.stringify({ score: 85, approve: true, rationale: "ok", gaps: [] }),
    requirements: JSON.stringify({ score: 88, approve: true, rationale: "must coperti", gaps: ["Aggiungere logging strutturato agli eventi auth"] }),
  });
  const verdict = aggregateVerdicts(verdicts, 75);
  assert.equal(verdict.approved, true);

  const decision = decideFromCouncil({ verdict, checklist });
  assert.equal(decision.complete, true);
  assert.equal(decision.reopen, false);
});
