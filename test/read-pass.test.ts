import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { oncePerPass, readPass } from "../src/core/read-pass.js";
import { managedPolicy } from "../src/core/managed-policy.js";
import { SurfaceRows } from "../src/tui/surface-rows.js";
import { padLine } from "../src/tui/terminal-text.js";

test("dentro un passaggio una lettura avviene una volta sola, fuori si ripete", () => {
  let reads = 0;
  const read = () => oncePerPass("chiave", () => ++reads);
  read(); read();
  assert.equal(reads, 2);
  readPass(() => { read(); readPass(read); read(); });
  assert.equal(reads, 3);
  readPass(read);
  assert.equal(reads, 4);
});

test("un errore chiude il passaggio e non viene ricordato", () => {
  let reads = 0;
  assert.throws(() => readPass(() => oncePerPass("guasta", () => { reads++; throw new Error("no"); })));
  oncePerPass("guasta", () => ++reads);
  oncePerPass("guasta", () => ++reads);
  assert.equal(reads, 3);
});

test("una regola aziendale cambiata vale dal passaggio successivo", t => {
  const dir = mkdtempSync(join(tmpdir(), "talos-pass-")), file = join(dir, "managed.json"), system = join(dir, "sistema", "managed.json");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env = { TALOS_MANAGED_PERMISSIONS: file };
  writeFileSync(file, JSON.stringify({ deniedModels: ["a/*"] }));
  assert.deepEqual(readPass(() => managedPolicy(env, system)).deniedModels, ["a/*"]);
  writeFileSync(file, JSON.stringify({ deniedModels: ["b/*", "c/*"] }));
  utimesSync(file, new Date(), new Date(Date.now() + 5000));
  assert.deepEqual(readPass(() => managedPolicy(env, system)).deniedModels, ["b/*", "c/*"]);
});

test("le righe uguali non si ricolorano e un tema o una larghezza nuovi le rifanno", () => {
  const rows = new SurfaceRows(), styled: string[] = [];
  const style = (mark: string) => (row: string) => { if (row !== " ") styled.push(row); return mark + row; };
  assert.deepEqual(rows.paint(["uno", "due", "uno"], 5, style("A")), ["Auno  ", "Adue  ", "Auno  "]);
  assert.equal(styled.length, 2);
  assert.deepEqual(rows.paint(["due", "tre"], 5, style("A")), ["Adue  ", "Atre  "]);
  assert.equal(styled.length, 3);
  assert.deepEqual(rows.paint(["due"], 5, style("B")), ["Bdue  "]);
  assert.deepEqual(rows.paint(["due"], 6, style("B")), ["B" + padLine("due", 6)]);
});
