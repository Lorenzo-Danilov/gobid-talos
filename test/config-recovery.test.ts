import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prepareStartupConfig, recoveryOptions } from "../src/tui/config-recovery.js";
import { InvalidConfigError } from "../src/core/config.js";
import { resetInvalidConfig } from "../src/core/config-storage.js";

function fixture(t: { after: (fn: () => void) => void }) {
  const dir = mkdtempSync(join(tmpdir(), "talos-recovery-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "config.json");
  writeFileSync(path, '{"providers":');
  return { dir, path, opts: { cwd: dir, env: { TALOS_CONFIG_DIR: dir } } };
}
const quiet = () => {};

test("recovery: reset conserva backup esatto e prosegue coi default", async (t) => {
  const { dir, path, opts } = fixture(t);
  assert.equal(await prepareStartupConfig(opts, true, async () => "reset", quiet), true);
  assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), {});
  const backups = readdirSync(dir).filter(n => n.endsWith(".bak"));
  assert.equal(backups.length, 1);
  assert.equal(readFileSync(join(dir, backups[0]!), "utf8"), '{"providers":');
});

for (const choice of ["manual", null] as const) {
  test(`recovery: ${choice ?? "annulla"} non modifica file`, async (t) => {
    const { dir, path, opts } = fixture(t);
    assert.equal(await prepareStartupConfig(opts, true, async () => choice, quiet), false);
    assert.equal(readFileSync(path, "utf8"), '{"providers":');
    assert.deepEqual(readdirSync(dir), ["config.json"]);
  });
}

test("recovery: non interattivo non chiama selettore e non scrive", async (t) => {
  const { dir, opts } = fixture(t);
  await assert.rejects(prepareStartupConfig(opts, false, async () => { throw new Error("non chiamare"); }, quiet), InvalidConfigError);
  assert.deepEqual(readdirSync(dir), ["config.json"]);
});

test("recovery: config valida non richiede selettore e non viene azzerata", async (t) => {
  const { dir, path, opts } = fixture(t);
  writeFileSync(path, '{"model":"custom"}');
  assert.equal(resetInvalidConfig(path), null);
  assert.equal(await prepareStartupConfig(opts, true, async () => { throw new Error("non chiamare"); }, quiet), true);
  assert.equal(readFileSync(path, "utf8"), '{"model":"custom"}');
  assert.deepEqual(readdirSync(dir), ["config.json"]);
});

test("recovery: file scomparso durante scelta termina senza ricrearlo", async (t) => {
  const { path, opts } = fixture(t);
  assert.equal(await prepareStartupConfig(opts, true, async () => { rmSync(path); return "reset"; }, quiet), false);
});

test("recovery: selettore espone entrambe le scelte e avverte sul login", () => {
  assert.deepEqual(recoveryOptions().map(o => o.value), ["reset", "manual"]);
  assert.match(recoveryOptions()[0]!.detail, /copia.*accedere/);
});

for (const raw of ["", "null", "[]", "42"]) {
  test(`recovery: reset gestisce ${JSON.stringify(raw)}`, async (t) => {
    const { path, opts } = fixture(t);
    writeFileSync(path, raw);
    assert.equal(await prepareStartupConfig(opts, true, async () => "reset", quiet), true);
    assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), {});
  });
}
