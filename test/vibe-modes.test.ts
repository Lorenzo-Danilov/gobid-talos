import { test } from "node:test";
import assert from "node:assert/strict";
import {
  VIBE_MODE_IDS,
  listVibeModes,
  parseVibeMode,
  renderVibeModeBlock,
  routeVibeMode,
  turnVibeModeBlock,
} from "../src/core/vibe-modes.js";

test("vibe modes: registry completo e id univoci", () => {
  const modes = listVibeModes({ TALOS_NO_GLOBAL_CONFIG: "1" });
  assert.equal(modes.length, VIBE_MODE_IDS.length);
  assert.equal(new Set(modes.map((mode) => mode.id)).size, modes.length);
  assert.deepEqual(modes.map(mode => mode.id), ["classic"]);
  for (const mode of modes) {
    assert.ok(mode.operatingRules.length >= 2, mode.id);
    assert.ok(mode.completionGates.length >= 2, mode.id);
    assert.ok(mode.context.totalTokens > 0, mode.id);
  }
});

test("vibe modes: parser valida auto e id noti", () => {
  assert.equal(parseVibeMode(" AUTO "), "classic");
  assert.equal(parseVibeMode("debug"), "classic");
  assert.equal(parseVibeMode("inventata"), undefined);
});

test("vibe modes: auto risolve sempre a classic senza classificare il testo", () => {
  assert.equal(routeVibeMode("auto", "trova il bug, riproduci l'errore e fai root cause").resolved, "classic");
  assert.equal(routeVibeMode("auto", "migliora la UI responsive e accessibilita' del frontend").resolved, "classic");
  assert.equal(routeVibeMode("auto", "esegui ultracheck completo").resolved, "classic");
});

test("vibe modes: auto non resuscita la lente precedente nei follow-up", () => {
  const route = routeVibeMode("auto", "continua", "migrate");
  assert.equal(route.resolved, "classic");
  assert.equal(route.confidence, 1);
});

test("vibe modes: profili predefiniti rimossi migrano a classic", () => {
  const route = routeVibeMode("security", "fammi un prototipo rapido", "flow");
  assert.equal(route.resolved, "classic");
  assert.equal(route.confidence, 1);
  assert.match(renderVibeModeBlock(route), /id=classic/);
});

test("vibe modes: le parole chiave non cambiano il profilo auto", () => {
  assert.equal(routeVibeMode("auto", "Update markdown documentation").resolved, "classic");
  assert.equal(routeVibeMode("auto", "Change the author field").resolved, "classic");
  assert.equal(routeVibeMode("auto", "Verifica vulnerabilita e autenticazione").resolved, "classic");
});

test("vibe modes: il profilo classic non aggiunge blocchi al turno, quelli personali si'", () => {
  const classic = routeVibeMode("classic", "aggiorna il README");
  assert.equal(turnVibeModeBlock(classic), "");
  const custom = { ...classic, resolved: "custom-revisore" as const };
  assert.equal(turnVibeModeBlock(custom, { TALOS_NO_GLOBAL_CONFIG: "1" }), renderVibeModeBlock(custom, { TALOS_NO_GLOBAL_CONFIG: "1" }));
  assert.match(turnVibeModeBlock(custom, { TALOS_NO_GLOBAL_CONFIG: "1" }), /\[VIBE_MODE\]/);
});
