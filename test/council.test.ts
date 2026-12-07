import { test } from "node:test";
import assert from "node:assert/strict";
import {
  councilEnabled,
  councilThreshold,
  councilRounds,
  councilAxes,
  councilOptions,
  selectEvaluators,
  parseEvaluatorVerdict,
  aggregateVerdicts,
  buildCouncilSteer,
  formatCouncilVerdict,
  type EvaluatorVerdict,
  type CouncilEvaluator,
} from "../src/gobidgroup/council.js";


test("council: OPT-IN, off di default, on via env", () => {
  assert.equal(councilEnabled({} as NodeJS.ProcessEnv), false);
  assert.equal(councilEnabled({ TALOS_COUNCIL: "1" } as NodeJS.ProcessEnv), true);
  assert.equal(councilEnabled({ TALOS_COUNCIL: "on" } as NodeJS.ProcessEnv), true);
  assert.equal(councilEnabled({ TALOS_COUNCIL: "false" } as NodeJS.ProcessEnv), false);
});

test("council: soglia default 75, override e clamp", () => {
  assert.equal(councilThreshold({} as NodeJS.ProcessEnv), 75);
  assert.equal(councilThreshold({ TALOS_COUNCIL_THRESHOLD: "90" } as NodeJS.ProcessEnv), 90);
  assert.equal(councilThreshold({ TALOS_COUNCIL_THRESHOLD: "999" } as NodeJS.ProcessEnv), 75);
});

test("council: rounds default 1, override", () => {
  assert.equal(councilRounds({} as NodeJS.ProcessEnv), 1);
  assert.equal(councilRounds({ TALOS_COUNCIL_ROUNDS: "3" } as NodeJS.ProcessEnv), 3);
  assert.equal(councilRounds({ TALOS_COUNCIL_ROUNDS: "0" } as NodeJS.ProcessEnv), 0);
});

test("council: axes default tutti, CSV filtra e deduplica", () => {
  assert.deepEqual([...councilAxes({} as NodeJS.ProcessEnv)], [
    "completeness",
    "correctness",
    "quality",
    "requirements",
  ]);
  assert.deepEqual(
    [...councilAxes({ TALOS_COUNCIL_AXES: "requirements,completeness,bogus,requirements" } as NodeJS.ProcessEnv)],
    ["requirements", "completeness"],
  );
});

test("council: options aggrega gli helper", () => {
  const o = councilOptions({ TALOS_COUNCIL: "1", TALOS_COUNCIL_THRESHOLD: "80" } as NodeJS.ProcessEnv);
  assert.equal(o.enabled, true);
  assert.equal(o.threshold, 80);
  assert.equal(o.rounds, 1);
  assert.equal(o.axes.length, 4);
});


test("council: selectEvaluators default = 4 assi, ordine stabile", () => {
  const evs = selectEvaluators();
  assert.deepEqual(evs.map((e) => e.axis), ["completeness", "correctness", "quality", "requirements"]);
  for (const e of evs) assert.match(e.system, /OUTPUT: SOLO JSON/);
});

test("council: selectEvaluators ignora assi sconosciuti", () => {
  const evs = selectEvaluators(["quality", "nope", "quality"]);
  assert.deepEqual(evs.map((e) => e.axis), ["quality"]);
});


const EV: CouncilEvaluator = selectEvaluators(["completeness"])[0]!;

test("council: parse verdetto JSON valido", () => {
  const v = parseEvaluatorVerdict('{"score": 80, "approve": true, "rationale": "ok", "gaps": []}', EV);
  assert.ok(v);
  assert.equal(v!.score, 80);
  assert.equal(v!.approve, true);
  assert.equal(v!.fallback, false);
});

test("council: parse JSON immerso in prosa, clamp score, gaps puliti", () => {
  const v = parseEvaluatorVerdict(
    'ecco il verdetto: {"score": 150, "approve": false, "rationale": "manca x", "gaps": ["a", " ", "b"]} fine',
    EV,
  );
  assert.ok(v);
  assert.equal(v!.score, 100);
  assert.deepEqual([...v!.gaps], ["a", "b"]);
});

test("council: parse deduce approve quando assente (score alto, no gaps)", () => {
  const v = parseEvaluatorVerdict('{"score": 85, "gaps": []}', EV);
  assert.ok(v);
  assert.equal(v!.approve, true);
  const v2 = parseEvaluatorVerdict('{"score": 40, "gaps": ["x"]}', EV);
  assert.equal(v2!.approve, false);
});

test("council: parse ritorna null su testo senza JSON", () => {
  assert.equal(parseEvaluatorVerdict("nessun json qui", EV), null);
});


function mk(axisId: string, score: number, approve: boolean, gaps: string[] = [], weight = 1): EvaluatorVerdict {
  return {
    id: axisId,
    axis: axisId as EvaluatorVerdict["axis"],
    title: `Valutatore ${axisId}`,
    weight,
    score,
    approve,
    rationale: approve ? "ok" : "no",
    gaps,
    fallback: false,
  };
}

test("council: aggrega media pesata, approva se soglia e consenso pieno", () => {
  const v = aggregateVerdicts(
    [mk("completeness", 90, true), mk("correctness", 80, true)],
    75,
  );
  assert.equal(v.completion, 85);
  assert.equal(v.approved, true);
  assert.deepEqual(v.consensus, { approve: 2, total: 2 });
  assert.deepEqual([...v.dissent], []);
});

test("council: un solo dissenso blocca anche con grado alto", () => {
  const v = aggregateVerdicts(
    [mk("completeness", 95, true), mk("correctness", 95, false, ["bug critico"])],
    75,
  );
  assert.equal(v.approved, false);
  assert.deepEqual([...v.dissent], ["Valutatore correctness"]);
  assert.deepEqual([...v.gaps], ["bug critico"]);
});

test("council: sotto soglia non approva anche con consenso", () => {
  const v = aggregateVerdicts([mk("completeness", 60, true), mk("correctness", 60, true)], 75);
  assert.equal(v.completion, 60);
  assert.equal(v.approved, false);
});

test("council: peso influenza il grado", () => {
  const v = aggregateVerdicts(
    [mk("completeness", 100, true, [], 3), mk("correctness", 0, true, [], 1)],
    50,
  );
  assert.equal(v.completion, 75);
});

test("council: gaps deduplicati tra assi", () => {
  const v = aggregateVerdicts(
    [mk("completeness", 50, false, ["x", "y"]), mk("correctness", 50, false, ["y", "z"])],
    75,
  );
  assert.deepEqual([...v.gaps].sort(), ["x", "y", "z"]);
});

test("council: concilio vuoto = non approvato", () => {
  const v = aggregateVerdicts([], 75);
  assert.equal(v.approved, false);
  assert.equal(v.completion, 0);
});


test("council: steer e' notazione Danilov con grado, dissensi e lacune", () => {
  const v = aggregateVerdicts([mk("completeness", 95, true), mk("correctness", 40, false, ["bug X"])], 75);
  const s = buildCouncilSteer("crea una API", v);
  assert.match(s, /INDICE/);
  assert.match(s, /DEFINIZIONI/);
  assert.match(s, /completamento=/);
  assert.match(s, /bug X/);
  assert.match(s, /correctness/);
});

test("council: format produce righe con esito per asse", () => {
  const v = aggregateVerdicts([mk("completeness", 90, true), mk("correctness", 40, false, ["x"])], 75);
  const f = formatCouncilVerdict(v);
  assert.match(f, /Valutatore completeness/);
  assert.match(f, /Valutatore correctness/);
  assert.match(f, /✓|✗/);
});
