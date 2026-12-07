import { test } from "node:test";
import assert from "node:assert/strict";
import {
  newVision,
  setTitle,
  setFinalGoal,
  setValue,
  addFeature,
  removeFeature,
  updateFeature,
  addAsset,
  removeAsset,
  validateVision,
  isValid,
  serializeVision,
  deserializeVision,
  summarizeVision,
} from "./form.js";
import { noopUploader } from "./ui.js";

test("newVision: crea draft vuoto con taskId e timestamp", () => {
  const v = newVision("T42");
  assert.equal(v.taskId, "T42");
  assert.equal(v.title, "");
  assert.equal(v.features.length, 0);
  assert.equal(v.assets.length, 0);
  assert.ok(v.createdAt);
  assert.ok(v.updatedAt);
});

test("setter: trimmano e sono immutabili", () => {
  const v0 = newVision("T1");
  const v1 = setTitle(v0, "  Vision X  ");
  assert.equal(v1.title, "Vision X");
  assert.equal(v0.title, ""); // immutabile
  const v2 = setFinalGoal(v1, " arrivare a Y ");
  assert.equal(v2.finalGoal, "arrivare a Y");
  const v3 = setValue(v2, " conta perche' Z ");
  assert.equal(v3.value, "conta perche' Z");
});

test("features: add/update/remove immutabili", () => {
  let v = newVision("T1");
  v = addFeature(v, { title: "  login  ", description: "  OAuth  " });
  assert.equal(v.features.length, 1);
  assert.equal(v.features[0]!.title, "login");
  assert.equal(v.features[0]!.description, "OAuth");
  const id = v.features[0]!.id;
  v = updateFeature(v, id, { priority: 1 });
  assert.equal(v.features[0]!.priority, 1);
  v = addFeature(v, { title: "logout" });
  assert.equal(v.features.length, 2);
  v = removeFeature(v, id);
  assert.equal(v.features.length, 1);
  assert.equal(v.features[0]!.title, "logout");
});

test("features: descrizione vuota diventa undefined", () => {
  let v = newVision("T1");
  v = addFeature(v, { title: "x", description: "   " });
  assert.equal(v.features[0]!.description, undefined);
});

test("assets: add idempotente su id, remove", () => {
  let v = newVision("T1");
  v = addAsset(v, { id: "a1", name: "mock.png", mime: "image/png" });
  v = addAsset(v, { id: "a1", name: "mock2.png" }); // sostituisce
  assert.equal(v.assets.length, 1);
  assert.equal(v.assets[0]!.name, "mock2.png");
  v = addAsset(v, { id: "a2", name: "spec.pdf" });
  assert.equal(v.assets.length, 2);
  v = removeAsset(v, "a1");
  assert.equal(v.assets.length, 1);
  assert.equal(v.assets[0]!.id, "a2");
});

test("validazione: campi obbligatori e almeno una feature", () => {
  let v = newVision("T1");
  let issues = validateVision(v);
  const fields = issues.map((i) => i.field);
  assert.ok(fields.includes("title"));
  assert.ok(fields.includes("finalGoal"));
  assert.ok(fields.includes("value"));
  assert.ok(fields.includes("features"));
  assert.equal(isValid(v), false);

  v = setTitle(v, "T");
  v = setFinalGoal(v, "G");
  v = setValue(v, "V");
  v = addFeature(v, { title: "f1" });
  issues = validateVision(v);
  assert.equal(issues.length, 0);
  assert.equal(isValid(v), true);
});

test("validazione: feature con titolo vuoto segnalata", () => {
  let v = newVision("T1");
  v = setTitle(v, "T");
  v = setFinalGoal(v, "G");
  v = setValue(v, "V");
  v = addFeature(v, { title: "ok" });
  // forza una feature con titolo vuoto via update
  const id = v.features[0]!.id;
  v = updateFeature(v, id, { title: "   " });
  const issues = validateVision(v);
  assert.ok(issues.some((i) => i.field.startsWith("features[") && i.field.endsWith(".title")));
});

test("serializza/deserializza: round-trip stabile", () => {
  let v = newVision("T7");
  v = setTitle(v, "Titolo");
  v = setFinalGoal(v, "Obiettivo");
  v = setValue(v, "Valore");
  v = addFeature(v, { title: "f1", description: "d1", priority: 2 });
  v = addAsset(v, { id: "a1", name: "img.png", mime: "image/png", size: 1234, source: "/tmp/img.png" });
  const json = serializeVision(v);
  const back = deserializeVision(json);
  assert.equal(back.taskId, "T7");
  assert.equal(back.title, "Titolo");
  assert.equal(back.finalGoal, "Obiettivo");
  assert.equal(back.value, "Valore");
  assert.equal(back.features.length, 1);
  assert.deepEqual(
    { t: back.features[0]!.title, d: back.features[0]!.description, p: back.features[0]!.priority },
    { t: "f1", d: "d1", p: 2 },
  );
  assert.equal(back.assets[0]!.size, 1234);
  assert.equal(back.assets[0]!.mime, "image/png");
});

test("deserializza: input parziale tollerato", () => {
  const back = deserializeVision(JSON.stringify({ taskId: "T1", title: "x" }));
  assert.equal(back.taskId, "T1");
  assert.equal(back.title, "x");
  assert.equal(back.features.length, 0);
  assert.equal(back.assets.length, 0);
});

test("summarize: include conteggi e campi", () => {
  let v = newVision("T1");
  v = setTitle(v, "Titolo");
  v = addFeature(v, { title: "f1" });
  const lines = summarizeVision(v);
  assert.ok(lines.some((l) => l.includes("Task: T1")));
  assert.ok(lines.some((l) => l.includes("Titolo: Titolo")));
  assert.ok(lines.some((l) => l.includes("Funzionalita' (1)")));
});

test("noopUploader: deduce nome e mime dall'estensione", async () => {
  const ref = await noopUploader.upload("/path/to/mockup.png", "T1");
  assert.equal(ref.name, "mockup.png");
  assert.equal(ref.mime, "image/png");
  assert.equal(ref.source, "/path/to/mockup.png");

  const pdf = await noopUploader.upload("C:\\docs\\spec.pdf", "T1");
  assert.equal(pdf.name, "spec.pdf");
  assert.equal(pdf.mime, "application/pdf");
});
