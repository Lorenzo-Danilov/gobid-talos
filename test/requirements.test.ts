import { test } from "node:test";
import assert from "node:assert/strict";
import {
  requirementsEnabled,
  requirementsMax,
  parseChecklist,
  buildRequirementsBlock,
  requirementsSummary,
} from "../src/gobidgroup/requirements.js";

test("requirements: enabled di default, off via env", () => {
  assert.equal(requirementsEnabled({} as NodeJS.ProcessEnv), true);
  assert.equal(requirementsEnabled({ TALOS_REQUIREMENTS: "0" } as NodeJS.ProcessEnv), false);
  assert.equal(requirementsEnabled({ TALOS_REQUIREMENTS: "off" } as NodeJS.ProcessEnv), false);
});

test("requirements: max default 12, override valido, ignora invalidi", () => {
  assert.equal(requirementsMax({} as NodeJS.ProcessEnv), 12);
  assert.equal(requirementsMax({ TALOS_REQUIREMENTS_MAX: "5" } as NodeJS.ProcessEnv), 5);
  assert.equal(requirementsMax({ TALOS_REQUIREMENTS_MAX: "0" } as NodeJS.ProcessEnv), 12);
  assert.equal(requirementsMax({ TALOS_REQUIREMENTS_MAX: "x" } as NodeJS.ProcessEnv), 12);
});

test("requirements: parsing estrae requisiti e criteri", () => {
  const json = JSON.stringify({
    requirements: [
      {
        id: "R1",
        text: "login utente con email e password",
        priority: "must",
        criteria: [
          { id: "R1.1", text: "credenziali valide -> sessione creata" },
          { id: "R1.2", text: "credenziali errate -> errore 401" },
        ],
      },
      { id: "R2", text: "logout", priority: "should", criteria: [] },
    ],
  });
  const cl = parseChecklist("auth", `prefisso ${json} suffisso`);
  assert.equal(cl.requirements.length, 2);
  assert.equal(cl.requirements[0]!.id, "R1");
  assert.equal(cl.requirements[0]!.priority, "must");
  assert.equal(cl.requirements[0]!.criteria.length, 2);
  assert.equal(cl.requirements[1]!.priority, "should");
});

test("requirements: parsing normalizza id/priority e genera id mancanti", () => {
  const json = JSON.stringify({
    requirements: [
      { text: "senza id", priority: "WEIRD", criteria: [{ text: "senza id criterio" }] },
    ],
  });
  const cl = parseChecklist("g", json);
  assert.equal(cl.requirements[0]!.id, "R1");
  assert.equal(cl.requirements[0]!.priority, "must");
  assert.equal(cl.requirements[0]!.criteria[0]!.id, "R1.1");
});

test("requirements: parsing scarta requisiti senza testo e applica il tetto", () => {
  const json = JSON.stringify({
    requirements: [
      { id: "R1", text: "valido", criteria: [] },
      { id: "R2", text: "", criteria: [] },
      { id: "R3", text: "altro", criteria: [] },
    ],
  });
  const cl = parseChecklist("g", json, 1);
  assert.equal(cl.requirements.length, 1);
  assert.equal(cl.requirements[0]!.text, "valido");
});

test("requirements: parsing su input non-JSON -> checklist vuota", () => {
  assert.equal(parseChecklist("g", "niente json qui").requirements.length, 0);
  assert.equal(parseChecklist("g", "{ rotto").requirements.length, 0);
});

test("requirements: il blocco e' notazione Danilov con goal, requisiti e criteri", () => {
  const cl = parseChecklist(
    "crea una SaaS",
    JSON.stringify({
      requirements: [
        { id: "R1", text: "auth utenti", priority: "must", criteria: [{ id: "R1.1", text: "login ok" }] },
      ],
    }),
  );
  const block = buildRequirementsBlock(cl);
  assert.match(block, /INDICE/);
  assert.match(block, /DEFINIZIONI/);
  assert.match(block, /RELAZIONI/);
  assert.match(block, /crea una SaaS/);
  assert.match(block, /auth utenti/);
  assert.match(block, /login ok/);
  assert.match(block, /MUST/);
});

test("requirements: blocco vuoto se non ci sono requisiti", () => {
  assert.equal(buildRequirementsBlock({ goal: "g", requirements: [] }), "");
});

test("requirements: summary conta totale, must e criteri", () => {
  const cl = parseChecklist(
    "g",
    JSON.stringify({
      requirements: [
        { id: "R1", text: "a", priority: "must", criteria: [{ text: "c1" }, { text: "c2" }] },
        { id: "R2", text: "b", priority: "should", criteria: [{ text: "c3" }] },
      ],
    }),
  );
  const s = requirementsSummary(cl);
  assert.equal(s.total, 2);
  assert.equal(s.must, 1);
  assert.equal(s.criteria, 3);
});
