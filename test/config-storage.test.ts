import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { updateConfigObject } from "../src/core/config-storage.js";
import { saveGlobalSettings } from "../src/core/settings.js";
import { saveCredential, deleteCredential } from "../src/core/credentials.js";

function fixture(t: { after: (fn: () => void) => void }) {
  const dir = mkdtempSync(join(tmpdir(), "talos-config-storage-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return { dir, path: join(dir, "config.json"), env: { TALOS_CONFIG_DIR: dir } };
}

test("config storage: tutti i writer preservano JSON corrotto o non-oggetto", (t) => {
  const { path, env } = fixture(t);
  for (const text of ['{"providers":', '', 'null', '[]', '42']) {
    writeFileSync(path, text);
    assert.equal(saveGlobalSettings(env, { model: "new" }), false);
    assert.equal(saveCredential(env, "gobidgroup", { apiKey: "test" }), false);
    assert.equal(deleteCredential(env, "gobidgroup"), false);
    assert.equal(readFileSync(path, "utf8"), text);
  }
});

test("config storage: settings e credenziali condividono salvataggi completi", (t) => {
  const { path, dir, env } = fixture(t);
  assert.equal(saveCredential(env, "gobidgroup", { apiKey: "test" }), true);
  assert.equal(saveGlobalSettings(env, { model: "chosen", ui: { theme: "dark" } }), true);
  assert.equal(saveCredential(env, "other", { apiKey: "other-test" }), true);
  assert.equal(deleteCredential(env, "other"), true);
  assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), {
    providers: { gobidgroup: { apiKey: "test" } }, model: "chosen", ui: { theme: "dark" },
  });
  assert.deepEqual(readdirSync(dir), ["config.json"]);
  if (process.platform !== "win32") assert.equal(statSync(path).mode & 0o777, 0o600);
});

test("config storage: serializzazione fallita lascia intatto il file e rilascia il lock", (t) => {
  const { path, dir } = fixture(t);
  writeFileSync(path, '{"model":"original"}');
  assert.throws(() => updateConfigObject(path, () => ({ unsupported: 1n })));
  assert.equal(readFileSync(path, "utf8"), '{"model":"original"}');
  assert.deepEqual(readdirSync(dir), ["config.json"]);
  updateConfigObject(path, (current) => ({ ...current, fast: true }));
  assert.equal(JSON.parse(readFileSync(path, "utf8")).fast, true);
});

test("config storage: processi concorrenti non perdono aggiornamenti", async (t) => {
  const { path, dir } = fixture(t);
  const moduleUrl = new URL("../src/core/config-storage.ts", import.meta.url).href;
  const children = Array.from({ length: 4 }, (_, id) => new Promise<void>((resolve, reject) => {
    const script = `import { updateConfigObject } from ${JSON.stringify(moduleUrl)};
      for (let n = 0; n < 15; n++) updateConfigObject(${JSON.stringify(path)}, c => ({ ...c, [${JSON.stringify(String(id))}]: n }));`;
    const child = spawn(process.execPath, ["--eval", script], { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (data) => { stderr += data; });
    child.on("error", reject);
    child.on("exit", (code) => code === 0 ? resolve() : reject(new Error(stderr || `exit ${code}`)));
  }));
  await Promise.all(children);
  assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), { "0": 14, "1": 14, "2": 14, "3": 14 });
  assert.deepEqual(readdirSync(dir), ["config.json"]);
});
