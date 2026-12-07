import { test } from "node:test";
import assert from "node:assert/strict";
import {
  normalizeVision,
  visionHasContent,
  buildLongTermContextBlock,
  injectLongTermContext,
  type VisionLike,
} from "../src/gobidgroup/long-term-context.js";

const vision: VisionLike = {
  taskId: "task-1",
  goal: "piattaforma di vision-editing collaborativa pronta in produzione",
  value: { statement: "ridurre i malintesi sui requisiti", beneficiary: "i team", metric: "rework -30%" },
  features: [
    { title: "editor della Vision", priority: "core", status: "agreed" },
    { title: "upload asset di esempio", priority: "important", status: "proposed" },
    { title: "feature gia' costruita", priority: "optional", status: "built" },
    { title: "feature scartata", priority: "optional", status: "dropped" },
  ],
  constraints: ["zero dipendenze a runtime"],
  nonGoals: ["app mobile nativa"],
  notes: ["ispirato a pi.dev"],
};

test("normalizeVision: mappa la forma vision-schema (goal/value.statement/features)", () => {
  const n = normalizeVision(vision);
  assert.equal(n.finalGoal, "piattaforma di vision-editing collaborativa pronta in produzione");
  assert.match(n.value, /ridurre i malintesi/);
  assert.match(n.value, /per i team/);
  assert.match(n.value, /metrica: rework -30%/);
  assert.equal(n.features.length, 3);
  assert.ok(n.features.some((f) => f.includes("editor della Vision") && f.includes("(core)")));
  assert.ok(n.features.some((f) => f.includes("[fatto]")));
  assert.ok(!n.features.some((f) => f.includes("scartata")));
  assert.equal(n.constraints.length, 2);
  assert.ok(n.constraints.some((c) => c.startsWith("non-goal:")));
});

test("normalizeVision: alias finalGoal e value stringa", () => {
  const n = normalizeVision({ finalGoal: "obiettivo X", value: "valore semplice" });
  assert.equal(n.finalGoal, "obiettivo X");
  assert.equal(n.value, "valore semplice");
});

test("visionHasContent: vero con contenuto, falso se vuota o assente", () => {
  assert.equal(visionHasContent(normalizeVision(vision)), true);
  assert.equal(visionHasContent(normalizeVision({})), false);
  assert.equal(visionHasContent(normalizeVision(null)), false);
  assert.equal(visionHasContent(normalizeVision(undefined)), false);
});

test("buildLongTermContextBlock: blocco Danilov con piani SEPARATI vision/immediato", () => {
  const block = buildLongTermContextBlock({
    vision,
    immediate: { goal: "implementare l'upload", castle: "asset-store", room: "endpoint POST" },
  });
  assert.match(block, /\[GOBIDGROUP_VISION\]/);
  assert.match(block, /@vision\[finale\]:.*stella_polare.*stabile/);
  assert.match(block, /piattaforma di vision-editing/);
  assert.match(block, /@vision\[funzionalita\]:/);
  assert.match(block, /@vision\[vincoli\]:/);
  assert.match(block, /@immediato\[corrente\]:.*momentaneo.*volatile/);
  assert.match(block, /implementare l'upload/);
  assert.match(block, /gruppo="asset-store"/);
  assert.match(block, /attivita="endpoint POST"/);
  assert.match(block, /@R1: @immediato\[corrente\] -> @vision\[finale\]/);
  assert.match(block, /@R2: @vision\[finale\] -> @immediato\[corrente\]/);
  assert.match(block, /OUTPUT:/);
});

test("buildLongTermContextBlock: degrado con grazia se Vision assente o vuota", () => {
  assert.equal(buildLongTermContextBlock({ vision: null }), "");
  assert.equal(buildLongTermContextBlock({ vision: {} }), "");
  assert.equal(buildLongTermContextBlock({ vision: undefined, immediate: { goal: "x" } }), "");
});

test("buildLongTermContextBlock: senza immediato segnala valore non_specificato", () => {
  const block = buildLongTermContextBlock({ vision: { goal: "G" } });
  assert.match(block, /@immediato\[corrente\]:.*non_specificato/);
});

test("injectLongTermContext: antepone il blocco al prompt immediato", () => {
  const prompt = "[GOBIDGROUP_GOAL]\nGOAL: fare la cosa\n\nINPUT_UTENTE\nciao";
  const out = injectLongTermContext(prompt, { vision, immediate: { goal: "fare la cosa" } });
  assert.ok(out.indexOf("[GOBIDGROUP_VISION]") < out.indexOf("[GOBIDGROUP_GOAL]"));
  assert.match(out, /INPUT_UTENTE\nciao/);
});

test("injectLongTermContext: prompt invariato se nessuna Vision", () => {
  const prompt = "[GOBIDGROUP_GOAL]\nGOAL: x";
  assert.equal(injectLongTermContext(prompt, { vision: null }), prompt);
  assert.equal(injectLongTermContext(prompt, {}), prompt);
});

import {
  createGobidGroupState,
  createGobidGroupGoal,
  setGobidGroupVision,
  wrapGobidGroupPrompt,
} from "../src/gobidgroup/runtime.js";

test("runtime: setGobidGroupVision e' immutabile e non tocca il goal momentaneo", () => {
  const base = createGobidGroupGoal(createGobidGroupState(), "goal momentaneo");
  const withVision = setGobidGroupVision(base, { goal: "visione finale" });
  assert.equal(base.vision, undefined);
  assert.equal(withVision.vision?.goal, "visione finale");
  assert.equal(withVision.goal, "goal momentaneo");
});

test("runtime: cambiare goal momentaneo NON cancella la Vision finale", () => {
  let st = setGobidGroupVision(createGobidGroupGoal(createGobidGroupState(), "g1"), { goal: "V" });
  st = createGobidGroupGoal(st, "g2");
  assert.equal(st.goal, "g2");
  assert.equal(st.vision?.goal, "V");
});

test("runtime: Vision e goal restano nello stato senza entrare nel messaggio utente", () => {
  const st = setGobidGroupVision(createGobidGroupGoal(createGobidGroupState(), "fare X ora"), {
    goal: "prodotto finale Y",
    value: { statement: "valore Z" },
  });
  const out = wrapGobidGroupPrompt(st, "richiesta utente", "sticky");
  assert.equal(out, "richiesta utente");
  assert.equal(st.vision?.goal, "prodotto finale Y");
  assert.equal(st.goal, "fare X ora");
});

test("runtime: senza Vision il prompt resta quello immediato", () => {
  const st = createGobidGroupGoal(createGobidGroupState(), "solo goal");
  const out = wrapGobidGroupPrompt(st, "u", "one-shot");
  assert.equal(out, "u");
});
