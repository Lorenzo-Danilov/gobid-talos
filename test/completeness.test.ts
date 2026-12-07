import { test } from "node:test";
import assert from "node:assert/strict";
import { completenessEnabled, completenessRounds, buildCompletenessSteer } from "../src/gobidgroup/completeness.js";

test("completeness: enabled di default, off via env", () => {
  assert.equal(completenessEnabled({} as NodeJS.ProcessEnv), true);
  assert.equal(completenessEnabled({ TALOS_COMPLETENESS: "0" } as NodeJS.ProcessEnv), false);
});

test("completeness: rounds default 2, override", () => {
  assert.equal(completenessRounds({} as NodeJS.ProcessEnv), 2);
  assert.equal(completenessRounds({ TALOS_COMPLETENESS_ROUNDS: "4" } as NodeJS.ProcessEnv), 4);
  assert.equal(completenessRounds({ TALOS_COMPLETENESS_ROUNDS: "0" } as NodeJS.ProcessEnv), 0);
});

test("completeness: lo steer e' notazione Danilov e include i pezzi mancanti", () => {
  const s = buildCompletenessSteer("crea una SaaS", ["auth utenti", "billing"]);
  assert.match(s, /INDICE/);
  assert.match(s, /DEFINIZIONI/);
  assert.match(s, /auth utenti/);
  assert.match(s, /billing/);
  assert.match(s, /COSTRUISCI|costruisci/);
});
