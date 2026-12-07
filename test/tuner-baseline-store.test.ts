import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  TunerBaselineStore,
  initialBaseline,
  mergeObservation,
  blendConfig,
  learningRate,
  parseBaseline,
  baselineToJSON,
  formatBaseline,
  blendPrior,
  DEFAULT_BASELINE_SCOPE,
  TUNER_BASELINE_SCHEMA_VERSION,
  type TunerBaseline,
} from "../src/gobidgroup/tuner-baseline-store.js";
import { DEFAULT_CONFIG, type TuneConfig } from "../src/gobidgroup/context-autotuner.js";

const NOW = "2026-01-01T00:00:00.000Z";

function tmp(): string {
  return mkdtempSync(join(tmpdir(), "tuner-baseline-"));
}

function tunedConfig(): TuneConfig {
  return {
    weights: { ...DEFAULT_CONFIG.weights, relevance: 1.8, conflictRisk: 2.0, tokenCost: 0.1 },
    thresholds: { high: 0.9, mid: 0.4 },
  };
}


test("learningRate cresce col guadagno e cala con le osservazioni", () => {
  const lowGain = learningRate(0, 0);
  const highGain = learningRate(0, 40);
  assert.ok(highGain > lowGain, "piu' guadagno -> alpha maggiore");
  const fresh = learningRate(0, 40);
  const aged = learningRate(50, 40);
  assert.ok(fresh > aged, "piu' osservazioni -> alpha minore (stabilita')");
  assert.ok(learningRate(0, 999) <= 0.5 + 1e-9);
  assert.ok(learningRate(999, 0) >= 0.1 - 1e-9);
});

test("blendConfig fonde via EMA e clampa nei range sani", () => {
  const base = DEFAULT_CONFIG;
  const obs = tunedConfig();
  const mid = blendConfig(base, obs, 0.5);
  assert.ok(mid.weights.relevance > base.weights.relevance);
  assert.ok(mid.weights.relevance < obs.weights.relevance);
  const a0 = blendConfig(base, obs, 0);
  assert.equal(a0.weights.relevance, base.weights.relevance);
  const a1 = blendConfig(base, obs, 1);
  assert.equal(a1.weights.relevance, obs.weights.relevance);
  assert.ok(mid.thresholds.mid <= mid.thresholds.high - 0.1 + 1e-9);
});

test("blendConfig non puo' divergere oltre i bound", () => {
  const wild: TuneConfig = {
    weights: { relevance: 99, dependency: 99, trust: 99, freshness: 99, novelty: 99, conflictRisk: 99, tokenCost: 99 },
    thresholds: { high: 99, mid: 99 },
  };
  const blended = blendConfig(DEFAULT_CONFIG, wild, 1);
  assert.ok(blended.weights.relevance <= 2.0);
  assert.ok(blended.weights.conflictRisk <= 2.5);
  assert.ok(blended.thresholds.high <= 1.8);
});


test("mergeObservation: un'osservazione migliore sposta la baseline", () => {
  const b0 = initialBaseline("proj", { now: NOW });
  const b1 = mergeObservation(b0, { config: tunedConfig(), score: 70, initialScore: 40 }, { now: NOW });
  assert.equal(b1.observations, 1);
  assert.equal(b1.bestScore, 70);
  assert.equal(b1.lastScore, 70);
  assert.ok(b1.config.weights.relevance > b0.config.weights.relevance);
});

test("mergeObservation: un'osservazione peggiore NON sposta la config (monotonia)", () => {
  let b = initialBaseline("proj", { now: NOW });
  b = mergeObservation(b, { config: tunedConfig(), score: 80, initialScore: 40 }, { now: NOW });
  const goodConfig = b.config;
  const worse = mergeObservation(b, { config: DEFAULT_CONFIG, score: 30 }, { now: NOW });
  assert.deepEqual(worse.config, goodConfig, "config invariata su peggioramento");
  assert.equal(worse.lastScore, 30, "ma lastScore registra l'andamento");
  assert.equal(worse.bestScore, 80, "bestScore resta il migliore");
  assert.equal(worse.observations, 2);
});


test("TunerBaselineStore persiste e ricarica la baseline fra aperture (cross-sessione)", () => {
  const dir = tmp();
  try {
    const s1 = TunerBaselineStore.open(dir, "myproj");
    assert.deepEqual(s1.startConfig("scopeA"), DEFAULT_CONFIG);
    s1.observe("scopeA", { config: tunedConfig(), score: 75, initialScore: 40 }, { now: NOW });

    const s2 = TunerBaselineStore.open(dir, "myproj");
    const b = s2.get("scopeA");
    assert.equal(b.observations, 1);
    assert.equal(b.bestScore, 75);
    assert.ok(b.config.weights.relevance > DEFAULT_CONFIG.weights.relevance);
    assert.ok(s2.startConfig("scopeA").weights.relevance > DEFAULT_CONFIG.weights.relevance);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("TunerBaselineStore: scope diversi imparano in modo indipendente", () => {
  const dir = tmp();
  try {
    const s = TunerBaselineStore.open(dir, "p");
    s.observe("alpha", { config: tunedConfig(), score: 70, initialScore: 40 }, { now: NOW });
    assert.deepEqual(s.startConfig("beta"), DEFAULT_CONFIG);
    assert.ok(s.startConfig("alpha").weights.relevance > DEFAULT_CONFIG.weights.relevance);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("TunerBaselineStore: due writer non perdono scope o osservazioni", () => {
  const dir = tmp();
  try {
    const first = TunerBaselineStore.open(dir, "shared-project");
    const second = TunerBaselineStore.open(dir, "shared-project");
    first.observe("alpha", { config: tunedConfig(), score: 70, initialScore: 40 }, { now: NOW });
    second.observe("beta", { config: tunedConfig(), score: 65, initialScore: 40 }, { now: NOW });

    const check = TunerBaselineStore.open(dir, "shared-project");
    assert.equal(check.get("alpha").observations, 1);
    assert.equal(check.get("beta").observations, 1);

    first.observe("alpha", { config: tunedConfig(), score: 72, initialScore: 70 }, { now: NOW });
    second.observe("alpha", { config: tunedConfig(), score: 73, initialScore: 72 }, { now: NOW });
    assert.equal(TunerBaselineStore.open(dir, "shared-project").get("alpha").observations, 3);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("get senza scope usa lo scope di default", () => {
  const dir = tmp();
  try {
    const s = TunerBaselineStore.open(dir, "p");
    const b = s.get();
    assert.equal(b.scope, DEFAULT_BASELINE_SCOPE);
    assert.equal(b.observations, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});


test("file corrotto: si riparte dai default senza lanciare", () => {
  const dir = tmp();
  try {
    writeFileSync(join(dir, "broken.tuner.json"), "{ non-json <<<", "utf8");
    const s = TunerBaselineStore.open(dir, "broken");
    assert.deepEqual(s.startConfig("x"), DEFAULT_CONFIG);
    assert.equal(s.all().length, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("parseBaseline riempie i campi mancanti e clampa i fuori-range", () => {
  const b = parseBaseline(
    { scope: "z", config: { weights: { relevance: 99 }, thresholds: { high: -5 } }, bestScore: 200, observations: -3 },
    "fallback",
  );
  assert.equal(b.scope, "z");
  assert.ok(b.config.weights.relevance <= 2.0, "relevance clampata");
  assert.ok(b.config.thresholds.high >= 0.6, "high clampata");
  assert.equal(b.bestScore, 100, "bestScore clampata a 100");
  assert.equal(b.observations, 0, "observations non negativa");
  assert.equal(b.version, TUNER_BASELINE_SCHEMA_VERSION);
});

test("roundtrip JSON: baselineToJSON -> parseBaseline preserva la config", () => {
  const b0 = mergeObservation(initialBaseline("rt", { now: NOW }), { config: tunedConfig(), score: 60, initialScore: 30 }, { now: NOW });
  const json = baselineToJSON(b0);
  const b1 = parseBaseline(json, "rt");
  assert.deepEqual(b1.config, b0.config);
  assert.equal(b1.bestScore, b0.bestScore);
  assert.equal(b1.observations, b0.observations);
});

test("formatBaseline produce un blocco Danilov leggibile", () => {
  const b = initialBaseline("demo", { now: NOW });
  const s = formatBaseline(b);
  assert.match(s, /\[TUNER_BASELINE:demo\]/);
  assert.match(s, /@pesi:/);
  assert.match(s, /@soglie:/);
});

test("il file su disco e' JSON valido e contiene lo scope", () => {
  const dir = tmp();
  try {
    const s = TunerBaselineStore.open(dir, "disk");
    s.observe("myscope", { config: tunedConfig(), score: 50, initialScore: 20 }, { now: NOW });
    const file = join(dir, "disk.tuner.json");
    assert.ok(existsSync(file));
    const raw = JSON.parse(readFileSync(file, "utf8")) as Record<string, TunerBaseline>;
    assert.ok(raw["myscope"]);
    assert.equal(raw["myscope"]!.scope, "myscope");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});


function maturedBaseline(scope: string, config: TuneConfig, observations: number, bestScore: number): TunerBaseline {
  return {
    version: TUNER_BASELINE_SCHEMA_VERSION,
    scope,
    config,
    bestScore,
    lastScore: bestScore,
    observations,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

test("blendPrior senza baseline mature non inventa niente", () => {
  assert.equal(blendPrior([]), null);
  assert.equal(blendPrior([maturedBaseline("a", tunedConfig(), 1, 46)]), null);
  assert.equal(blendPrior([maturedBaseline("b", tunedConfig(), 10, 0)]), null);
});

test("blendPrior media le baseline mature e resta nei range sani", () => {
  const alta = maturedBaseline("alta", tunedConfig(), 30, 100);
  const bassa = maturedBaseline("bassa", DEFAULT_CONFIG, 4, 60);
  const prior = blendPrior([alta, bassa]);
  assert.ok(prior);
  const rel = prior!.weights.relevance;
  const [lo, hi] = [
    Math.min(tunedConfig().weights.relevance, DEFAULT_CONFIG.weights.relevance),
    Math.max(tunedConfig().weights.relevance, DEFAULT_CONFIG.weights.relevance),
  ];
  assert.ok(rel >= lo && rel <= hi, `il prior deve stare fra le due config: ${rel}`);
  const meta = (lo + hi) / 2;
  const versoAlta = Math.abs(rel - tunedConfig().weights.relevance) < Math.abs(rel - meta);
  assert.ok(versoAlta || Math.abs(rel - meta) < 1e-9, "l'esperienza migliore deve pesare di piu'");
  assert.ok(prior!.thresholds.mid < prior!.thresholds.high);
});

test("uno scope nuovo eredita dalle baseline sorelle nella stessa cartella", () => {
  const dir = tmp();
  try {
    const veterano = TunerBaselineStore.open(dir, "progetto-vecchio");
    for (let i = 0; i < 5; i += 1) {
      veterano.observe("vecchio", { config: tunedConfig(), score: 60 + i * 8, initialScore: 30 }, { now: NOW });
    }
    const appreso = veterano.startConfig("vecchio");
    assert.notDeepEqual(appreso, DEFAULT_CONFIG, "il veterano deve avere imparato qualcosa");

    const nuovo = TunerBaselineStore.open(dir, "progetto-nuovo");
    const partenza = nuovo.startConfig("mai-visto");
    assert.notDeepEqual(partenza, DEFAULT_CONFIG, "lo scope nuovo deve ereditare il prior");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("il prior non sovrascrive uno scope che ha gia' imparato", () => {
  const dir = tmp();
  try {
    const altro = TunerBaselineStore.open(dir, "altro-progetto");
    for (let i = 0; i < 5; i += 1) {
      altro.observe("altro", { config: tunedConfig(), score: 70 + i, initialScore: 30 }, { now: NOW });
    }
    const mio = TunerBaselineStore.open(dir, "mio-progetto");
    mio.observe("mio", { config: DEFAULT_CONFIG, score: 55, initialScore: 55 }, { now: NOW });
    const suo = mio.get("mio");
    const riaperto = TunerBaselineStore.open(dir, "mio-progetto");
    assert.deepEqual(riaperto.startConfig("mio"), suo.config, "l'appreso proprio vince sul prior");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("senza sorelle mature lo scope nuovo resta ai default (non-regressione)", () => {
  const dir = tmp();
  try {
    const acerbo = TunerBaselineStore.open(dir, "acerbo");
    acerbo.observe("poco", { config: tunedConfig(), score: 46, initialScore: 46 }, { now: NOW });
    const nuovo = TunerBaselineStore.open(dir, "nuovo");
    assert.deepEqual(nuovo.startConfig("mai-visto"), DEFAULT_CONFIG);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("il prior entra anche nell'apprendimento, non solo nella lettura", () => {
  const dir = tmp();
  try {
    const veterano = TunerBaselineStore.open(dir, "vet");
    for (let i = 0; i < 6; i += 1) {
      veterano.observe("vet", { config: tunedConfig(), score: 60 + i * 6, initialScore: 30 }, { now: NOW });
    }
    const prior = TunerBaselineStore.open(dir, "fresco").startConfig("fresco-scope");

    const fresco = TunerBaselineStore.open(dir, "fresco");
    const dopo = fresco.observe("fresco-scope", { config: tunedConfig(), score: 50, initialScore: 50 }, { now: NOW });
    const atteso = mergeObservation(
      { ...initialBaseline("fresco-scope", { now: NOW }), config: prior },
      { config: tunedConfig(), score: 50, initialScore: 50 },
      { now: NOW },
    );
    assert.deepEqual(dopo.config, atteso.config);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
