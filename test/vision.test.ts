import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  VISION_SCHEMA_VERSION,
  createVision,
  parseVision,
  visionFromJSON,
  visionToJSON,
  validateVision,
  isVisionValid,
  updateVision,
  visionSummary,
  visionCompleteness,
  buildVisionBlock,
  GobidGroupVisionStore,
  type Vision,
} from "../src/gobidgroup/vision.js";

const NOW = "2024-01-01T00:00:00.000Z";

function sample(): Vision {
  return createVision(
    {
      taskId: "T42",
      goal: "spedire un editor di vision end-to-end",
      value: { statement: "team allineato sull'obiettivo", beneficiary: "il team", metric: "rework -30%" },
      features: [
        { title: "definire l'obiettivo", priority: "core", status: "built" },
        { title: "elencare le funzionalita'", priority: "core", status: "agreed" },
        { title: "tema scuro", priority: "optional", status: "proposed" },
        { title: "feature scartata", status: "dropped" },
      ],
      readiness: [
        { text: "test verdi", met: true },
        { text: "docs aggiornate", met: false },
      ],
    },
    { now: NOW },
  );
}

test("vision: createVision applica default, genera id e timestamp", () => {
  const v = sample();
  assert.equal(v.version, VISION_SCHEMA_VERSION);
  assert.equal(v.taskId, "T42");
  assert.equal(v.createdAt, NOW);
  assert.equal(v.updatedAt, NOW);
  assert.equal(v.features[0]!.id, "F1");
  assert.equal(v.features[1]!.id, "F2");
  assert.equal(v.readiness[0]!.id, "RP1");
  assert.equal(v.features[3]!.priority, "core");
});

test("vision: value da stringa diventa statement", () => {
  const v = createVision({ taskId: "T1", goal: "g", value: "perche' conta" }, { now: NOW });
  assert.equal(v.value.statement, "perche' conta");
  assert.equal(v.value.beneficiary, undefined);
});

test("vision: validateVision segnala campi mancanti", () => {
  const v = createVision({ taskId: "", goal: "", value: "" }, { now: NOW });
  const issues = validateVision(v);
  const fields = issues.map((i) => i.field);
  assert.ok(fields.includes("taskId"));
  assert.ok(fields.includes("goal"));
  assert.ok(fields.includes("value.statement"));
  assert.equal(isVisionValid(v), false);
});

test("vision: una Vision completa e' valida", () => {
  assert.equal(isVisionValid(sample()), true);
});

test("vision: validateVision rileva id duplicati", () => {
  const base = sample();
  const dup: Vision = {
    ...base,
    features: [base.features[0]!, { ...base.features[1]!, id: "F1" }],
  };
  const issues = validateVision(dup);
  assert.ok(issues.some((i) => i.message.includes("duplicato")));
});

test("vision: parseVision estrae da testo con rumore attorno", () => {
  const json = visionToJSON(sample());
  const v = parseVision(`prefisso ${json} suffisso`);
  assert.ok(v);
  assert.equal(v!.taskId, "T42");
  assert.equal(v!.features.length, 4);
});

test("vision: parseVision su input non-JSON -> null", () => {
  assert.equal(parseVision("niente json"), null);
  assert.equal(parseVision("{ rotto"), null);
});

test("vision: roundtrip toJSON/fromJSON conserva il modello", () => {
  const v = sample();
  const back = visionFromJSON(visionToJSON(v));
  assert.ok(back);
  assert.deepEqual(back, v);
});

test("vision: parseVision conserva i timestamp esistenti", () => {
  const v = sample();
  const back = parseVision(visionToJSON(v), { now: "2025-12-31T00:00:00.000Z" });
  assert.equal(back!.createdAt, NOW);
  assert.equal(back!.updatedAt, NOW);
});

test("vision: updateVision e' immutabile e rinfresca updatedAt", () => {
  const v = sample();
  const next = updateVision(v, { goal: "nuovo obiettivo" }, { now: "2025-06-01T00:00:00.000Z" });
  assert.equal(v.goal, "spedire un editor di vision end-to-end");
  assert.equal(next.goal, "nuovo obiettivo");
  assert.equal(next.updatedAt, "2025-06-01T00:00:00.000Z");
  assert.equal(next.createdAt, NOW);
});

test("vision: summary esclude le dropped e conta core/built/readiness", () => {
  const s = visionSummary(sample());
  assert.equal(s.features, 3);
  assert.equal(s.coreFeatures, 2);
  assert.equal(s.builtFeatures, 1);
  assert.equal(s.readiness, 2);
  assert.equal(s.readinessMet, 1);
});

test("vision: completeness ratio e production-ready", () => {
  const c = visionCompleteness(sample());
  assert.equal(c.coreBuilt, 1);
  assert.equal(c.coreTotal, 2);
  assert.equal(c.readinessMet, 1);
  assert.equal(c.readinessTotal, 2);
  assert.equal(c.ratio, 0.5);
  assert.equal(c.productionReady, false);
});

test("vision: completeness 1 quando tutto e' fatto", () => {
  const v = createVision(
    {
      taskId: "T1",
      goal: "g",
      value: "v",
      features: [{ title: "core ok", priority: "core", status: "built" }],
      readiness: [{ text: "ok", met: true }],
    },
    { now: NOW },
  );
  const c = visionCompleteness(v);
  assert.equal(c.ratio, 1);
  assert.equal(c.productionReady, true);
});

test("vision: completeness 1 senza core ne criteri", () => {
  const v = createVision({ taskId: "T1", goal: "g", value: "v" }, { now: NOW });
  assert.equal(visionCompleteness(v).ratio, 1);
});

test("vision: buildVisionBlock e' notazione Danilov con le sezioni chiave", () => {
  const block = buildVisionBlock(sample());
  assert.match(block, /\[GOBIDGROUP_VISION\]/);
  assert.match(block, /INDICE/);
  assert.match(block, /DEFINIZIONI/);
  assert.match(block, /RELAZIONI/);
  assert.match(block, /OUTPUT/);
  assert.match(block, /spedire un editor di vision/);
  assert.match(block, /CORE/);
  assert.match(block, /MET/);
  assert.doesNotMatch(block, /feature scartata/);
});

test("vision: buildVisionBlock vuoto senza goal", () => {
  const v = createVision({ taskId: "T1", goal: "", value: "v" }, { now: NOW });
  assert.equal(buildVisionBlock(v), "");
});

test("vision: store persiste, rilegge e aggiorna per sessione", () => {
  const dir = mkdtempSync(join(tmpdir(), "vision-store-"));
  try {
    const store = GobidGroupVisionStore.open(dir, "sess1");
    assert.equal(store.has("T42"), false);
    store.set(sample());
    assert.equal(store.has("T42"), true);
    assert.equal(store.get("T42")!.goal, "spedire un editor di vision end-to-end");

    const reopened = GobidGroupVisionStore.open(dir, "sess1");
    assert.equal(reopened.get("T42")!.taskId, "T42");
    assert.equal(reopened.all().length, 1);

    const upd = reopened.update("T42", { goal: "cambiato" }, { now: NOW });
    assert.equal(upd!.goal, "cambiato");
    assert.equal(GobidGroupVisionStore.open(dir, "sess1").get("T42")!.goal, "cambiato");

    assert.equal(reopened.update("nope", { goal: "x" }), undefined);

    assert.equal(reopened.remove("T42"), true);
    assert.equal(reopened.remove("T42"), false);
    assert.equal(GobidGroupVisionStore.open(dir, "sess1").has("T42"), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("vision: store ignora file corrotto e riparte vuoto", () => {
  const dir = mkdtempSync(join(tmpdir(), "vision-store-"));
  try {
    const store = GobidGroupVisionStore.open(dir, "broken");
    assert.equal(store.all().length, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
