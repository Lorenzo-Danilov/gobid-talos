import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  consensoAffermativo,
  leggiOnboarding,
  LINGUE,
  LINK_PRIVACY,
  LINK_TERMINI,
  salvaOnboarding,
  serveLingua,
  serveTermini,
  TERMINI_VERSIONE,
  TESTI,
} from "../src/tui/onboarding.js";


function envTemporaneo(): NodeJS.ProcessEnv {
  const dir = mkdtempSync(join(tmpdir(), "talos-onboarding-"));
  return { TALOS_CONFIG_DIR: dir, HOME: dir, USERPROFILE: dir } as NodeJS.ProcessEnv;
}

test("onboarding: roundtrip di lingua e termini, con versionamento", () => {
  const env = envTemporaneo();
  const vuoto = leggiOnboarding(env);
  assert.equal(serveLingua(vuoto), true);
  assert.equal(serveTermini(vuoto), true);

  assert.equal(salvaOnboarding(env, { lingua: "en" }), true);
  const conLingua = leggiOnboarding(env);
  assert.equal(conLingua.lingua, "en");
  assert.equal(serveLingua(conLingua), false);
  assert.equal(serveTermini(conLingua), true);

  salvaOnboarding(env, { ...conLingua, terminiVersione: TERMINI_VERSIONE, terminiQuando: "2026-08-18T00:00:00Z" });
  const completo = leggiOnboarding(env);
  assert.equal(serveTermini(completo), false);
  salvaOnboarding(env, { ...completo, terminiVersione: "2025-01" });
  assert.equal(serveTermini(leggiOnboarding(env)), true);
});

test("onboarding: consenso interpretato nella lingua scelta", () => {
  assert.equal(consensoAffermativo("si", "it"), true);
  assert.equal(consensoAffermativo("SÌ", "it"), true);
  assert.equal(consensoAffermativo("s", "it"), true);
  assert.equal(consensoAffermativo("yes", "it"), false);
  assert.equal(consensoAffermativo("yes", "en"), true);
  assert.equal(consensoAffermativo("Y", "en"), true);
  assert.equal(consensoAffermativo("si", "en"), false);
  assert.equal(consensoAffermativo("no", "it"), false);
});

test("onboarding: i link legali sono quelli ufficiali di gobidgroup.com", () => {
  assert.equal(LINK_TERMINI, "https://gobidgroup.com/terms");
  assert.equal(LINK_PRIVACY, "https://gobidgroup.com/privacy");
});

test("onboarding: il dizionario copre le stesse voci in ogni lingua", () => {
  assert.equal(LINGUE.length >= 2, true);
  const chiaviIt = Object.keys(TESTI.it).sort();
  const chiaviEn = Object.keys(TESTI.en).sort();
  assert.deepEqual(chiaviEn, chiaviIt);
  for (const lingua of ["it", "en"] as const) {
  }
});
