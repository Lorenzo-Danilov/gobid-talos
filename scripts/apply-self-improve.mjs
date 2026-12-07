import { runLearningFeedbackLoop } from "../src/gobidgroup/context-feedback-loop.js";

const sessionDir = process.argv[2] || ".talos";
const storeId = process.argv[3] || "self-improve-run";
const scope = process.argv[4] || "memory-os";
const now = Date.parse("2025-01-01T00:00:00Z");

const input = {
  sessionDir,
  scopeId: storeId,
  userText:
    "continua: migliora l'architettura del context del Memory OS, recupera le decisioni e i task aperti",
  totalTokens: 2000,
  now,
};

function fmt(n) {
  return typeof n === "number" ? n.toFixed(2) : String(n);
}

function runTurn(label) {
  const { loop, compiled, baseline } = runLearningFeedbackLoop(input, {
    dir: sessionDir,
    storeId,
    scope,
  });
  const w = baseline.config.weights;
  const t = baseline.config.thresholds;
  console.log(`\n=== ${label} ===`);
  console.log(
    `anello: rounds=${loop.rounds}  initialScore=${fmt(loop.initialScore)} -> bestScore=${fmt(loop.bestScore)}  converged=${loop.converged}`,
  );
  console.log(
    `pack: tokensUsed=${compiled.tokensUsed}  selected=${compiled.selected.length}`,
  );
  console.log(
    `metriche: utility=${fmt(compiled.metrics.contextUtility)}  stale=${fmt(compiled.metrics.staleMemoryRate)}  evidence_cov=${fmt(compiled.metrics.evidenceCoverage)}  decision_consistency=${compiled.metrics.decisionConsistency}`,
  );
  console.log(
    `baseline APPRESA: observations=${baseline.observations}  lastScore=${fmt(baseline.lastScore)}  bestScore=${fmt(baseline.bestScore)}`,
  );
  console.log(
    `  pesi: relevance=${fmt(w.relevance)} dependency=${fmt(w.dependency)} trust=${fmt(w.trust)} freshness=${fmt(w.freshness)} novelty=${fmt(w.novelty)} conflictRisk=${fmt(w.conflictRisk)} tokenCost=${fmt(w.tokenCost)}`,
  );
  console.log(`  soglie: high=${fmt(t.high)} mid=${fmt(t.mid)}`);
  return baseline;
}

console.log("APPLICAZIONE AUTO-MIGLIORAMENTO MEMORY OS (run reale)");
console.log(`store: dir=${sessionDir} id=${storeId} scope=${scope}`);

const b1 = runTurn("TURNO 1 (parte dalla baseline corrente)");
const b2 = runTurn("TURNO 2 (riparte dall'architettura gia' appresa)");

console.log("\n=== DELTA CROSS-TURNO ===");
console.log(`observations: ${b1.observations} -> ${b2.observations}  (apprendimento cumulativo: ${b2.observations > b1.observations ? "SI" : "NO"})`);
const moved =
  JSON.stringify(b1.config) !== JSON.stringify(b2.config);
console.log(`config baseline mossa fra turni: ${moved ? "SI" : "NO (gia' stabile/convergente)"}`);
console.log(`monotonia (non degrada): ${b2.bestScore >= b1.bestScore ? "OK" : "VIOLATA"}`);
