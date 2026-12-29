import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildConfig } from "../src/core/config.js";
import {
  DANILOV_SYSTEM_BLOCK,
  createDanilovState,
  createDanilovGoal,
  wrapDanilovPrompt,
  DanilovRuntime,
} from "../src/danilov/runtime.js";
import { DanilovPlanStore } from "../src/danilov/plan-store.js";

test("danilov: system block richiede voce naturale e piano verificato", () => {
  assert.match(DANILOV_SYSTEM_BLOCK, /naturale/);
  assert.match(DANILOV_SYSTEM_BLOCK, /danilov_mark/);
  assert.match(DANILOV_SYSTEM_BLOCK, /recall/);
  assert.doesNotMatch(DANILOV_SYSTEM_BLOCK, /Danilov|INDICE|castello|regno/);
});

test("config: il metodo nativo in notazione vive nel profilo danilov, non nella chat", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-danilov-"));
  const chat = buildConfig({ cwd: dir, env: { TALOS_NO_GLOBAL_CONFIG: "1" } as NodeJS.ProcessEnv });
  assert.doesNotMatch(chat.system, /Metodo Danilov\/Danilov nativo/);
  const nativo = buildConfig({
    cwd: dir,
    env: { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_HOST_PROFILE: "danilov" } as NodeJS.ProcessEnv,
  });
  assert.match(nativo.system, /^# Talos/m);
  assert.doesNotMatch(nativo.system, /Metodo Danilov\/Danilov nativo/);
});

test("danilov: createDanilovGoal NON crea castelli automatici (niente default)", () => {
  const state = createDanilovGoal(createDanilovState(), "Integrare il metodo");
  assert.equal(state.goal, "Integrare il metodo");
  assert.equal(state.kingdom.castles.length, 0);
});

test("danilov: il messaggio del turno resta identico al testo dell'utente", () => {
  const state = createDanilovGoal(createDanilovState(), "Costruisci il pannello");
  const wrapped = wrapDanilovPrompt(state, "Usa layout compatto", "one-shot");

  assert.equal(wrapped, "Usa layout compatto");
  assert.doesNotMatch(wrapped, /DANILOV_GOAL|GOAL:|MODE:|INPUT_UTENTE/);
});

test("danilov: un checkpoint di un altro obiettivo non entra nel prompt", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-vcp-"));
  writeFileSync(join(dir, ".danilov-compact.md"), [
    '@stato[goal]: valore="Vecchio obiettivo", mode=sticky',
    `@fatto[old/T01]: titolo="vecchio", prove="${"payload-storico ".repeat(1_000)}"`,
  ].join("\n"));
  const runtime = new DanilovRuntime(dir, "sticky");
  const prepared = runtime.prepareUserInput("Implementa il nuovo import delle chat");
  assert.doesNotMatch(prepared.input, /CHECKPOINT_PRECEDENTE|payload-storico|Vecchio obiettivo/);
  assert.ok(prepared.input.length < 1_000);
});

test("danilov: GOAL resta una chiave breve nello stato senza duplicare INPUT_UTENTE", () => {
  const input = `Realizza ${"dettaglio ".repeat(300)}`.trim();
  const runtime = new DanilovRuntime("unused", "sticky");
  const prepared = runtime.prepareUserInput(input);
  assert.equal(runtime.state().goal?.length, 240);
  assert.equal(prepared.input, input);
  assert.doesNotMatch(prepared.input, /DANILOV_GOAL|GOAL:|MODE:|INPUT_UTENTE|CHECKPOINT_PRECEDENTE|danilov-compact/);
});

test("danilov: il castello REALE arriva dal plan store (loadPlan)", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-danilov-"));
  const runtime = new DanilovRuntime(dir, "sticky");
  runtime.prepareUserInput("Sistema X");
  assert.equal(runtime.state().kingdom.castles.length, 0);

  DanilovPlanStore.open(dir, "kw").setCastle("master", "Sistema X", ["passo uno", "passo due"]);
  assert.equal(runtime.loadPlan(dir, "kw"), true);
  const castle = runtime.state().kingdom.castles[0];
  assert.equal(castle?.tasks.length, 2);
  assert.equal(castle?.tasks[0]?.id, "T01");
  assert.equal(runtime.hasCustomPlan(), true);
});

test("danilov: initialMode rende il metodo nativo (sticky) di default", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-danilov-"));
  const native = new DanilovRuntime(dir, "sticky");
  assert.equal(native.state().mode, "sticky");

  const prepared = native.prepareUserInput("Sistema la UI");
  assert.equal(prepared.active, true);
  assert.equal(prepared.input, "Sistema la UI");
  assert.equal(native.state().goal, "Sistema la UI");

  assert.equal(new DanilovRuntime(dir).state().mode, "off");
});

test("danilov: runtime gestisce on/off/one-shot/sticky", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-danilov-"));
  const runtime = new DanilovRuntime(dir);

  assert.equal(runtime.handleCommand("on").kind, "status");
  assert.equal(runtime.state().mode, "sticky");

  const sticky = runtime.prepareUserInput("Aggiorna la TUI");
  assert.equal(sticky.active, true);
  assert.equal(sticky.input, "Aggiorna la TUI");
  assert.equal(runtime.state().goal, "Aggiorna la TUI");

  const off = runtime.handleCommand("off");
  assert.equal(off.kind, "status");
  assert.equal(runtime.state().mode, "off");

  const oneShot = runtime.handleCommand("Verifica compact");
  assert.equal(oneShot.kind, "input");
  assert.equal(runtime.state().mode, "off");
});

import { validateKingdom, buildValidationSteer } from "../src/danilov/runtime.js";
import { DanilovPlanStore as PS } from "../src/danilov/plan-store.js";

test("validateKingdom: TRUE solo se tutte le stanze sono illuminate", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-vk-"));
  const store = PS.open(dir, "vk");
  store.setCastle("master", "X", ["a", "b", "c"]);
  store.mark("master", "T01", "completed");
  store.mark("master", "T02", "completed");
  const rt = new DanilovRuntime(dir, "sticky");
  rt.prepareUserInput("goal");
  rt.loadPlan(dir, "vk");
  let v = validateKingdom(rt.state());
  assert.equal(v.ok, false);
  assert.deepEqual(v.pending, ["T03"]);
  assert.equal(v.done, 2);
  assert.equal(v.total, 3);
  PS.open(dir, "vk").mark("master", "T03", "completed");
  rt.loadPlan(dir, "vk");
  v = validateKingdom(rt.state());
  assert.equal(v.ok, true);
  assert.equal(v.done, 3);
});

test("validateKingdom: stanza failed = risolta ma verdetto FALSE", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-vk-"));
  PS.open(dir, "f").setCastle("master", "X", ["a", "b"]);
  PS.open(dir, "f").mark("master", "T01", "completed");
  PS.open(dir, "f").mark("master", "T02", "failed");
  const rt = new DanilovRuntime(dir, "sticky");
  rt.prepareUserInput("g");
  rt.loadPlan(dir, "f");
  const v = validateKingdom(rt.state());
  assert.equal(v.ok, false);
  assert.deepEqual(v.pending, []);
  assert.deepEqual(v.failed, ["T02"]);
  assert.match(buildValidationSteer(v), /VALIDAZIONE/);
});

test("clearing activities preserves native planning for the next request", () => {
  const runtime = new DanilovRuntime("unused", "sticky");
  runtime.prepareUserInput("Prima richiesta");
  runtime.handleCommand("clear");
  assert.equal(runtime.state().goal, null);
  assert.equal(runtime.state().mode, "sticky");
  assert.equal(runtime.prepareUserInput("Seconda richiesta").active, true);
  assert.equal(runtime.state().goal, "Seconda richiesta");
});
