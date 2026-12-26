import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bootstrap } from "../src/core/bootstrap.js";
import { attachPrintedFiles } from "../src/tui/print-attachments.js";

const PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

async function attach(prompt: string) {
  const root = mkdtempSync(join(tmpdir(), "talos-print-")), cwd = join(root, "repo"), config = join(root, "config");
  mkdirSync(cwd); mkdirSync(config);
  writeFileSync(join(cwd, "a.ts"), "uno\ndue\n"); writeFileSync(join(cwd, "vietato.ts"), "riservato"); writeFileSync(join(cwd, "chiesto.ts"), "domanda");
  writeFileSync(join(cwd, ".env"), "CHIAVE=valore-finto-lungo"); writeFileSync(join(cwd, "foto.png"), Buffer.from(PIXEL, "base64"));
  writeFileSync(join(config, "permissions.json"), JSON.stringify({ permissions: { deny: ["Read(vietato.ts)"], ask: ["Read(chiesto.ts)"] } }));
  const harness = await bootstrap({ cwd, env: { HOME: root, TALOS_CONFIG_DIR: config } });
  try { return await attachPrintedFiles(prompt, harness, new AbortController().signal); } finally { await harness.dispose(); }
}

test("talos -p allega i file di testo scritti con @", async () => {
  const { input, skipped } = await attach("spiega @a.ts#2 e scrivi a mario@example.com");
  assert.equal(input, 'spiega @a.ts#2 e scrivi a mario@example.com\n\n<file path="a.ts" lines="2-2">\n2\tdue\n</file>');
  assert.deepEqual(skipped, []);
});

test("talos -p allega le immagini come immagini", async () => {
  const { input } = await attach("descrivi @foto.png");
  assert.ok(Array.isArray(input));
  assert.deepEqual(input.map(part => part.type), ["text", "image"]);
  assert.equal(input[1].data, PIXEL);
});

test("talos -p non allega segreti né file vietati o da confermare, e lo dice", async () => {
  const { input, skipped } = await attach("leggi @.env @vietato.ts @chiesto.ts @assente.ts");
  assert.equal(input, "leggi @.env @vietato.ts @chiesto.ts @assente.ts");
  assert.deepEqual(skipped, [".env", "vietato.ts", "chiesto.ts"]);
});
