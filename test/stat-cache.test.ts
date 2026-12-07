import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createStatCache } from "../src/gobidgroup/stat-cache.js";

test("stat cache: riusa il valore finche' il file non cambia e rilegge ogni modifica", t => {
  const root = mkdtempSync(join(tmpdir(), "talos-stat-cache-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, "a.json");
  let parses = 0;
  const cache = createStatCache(raw => { parses++; return JSON.parse(raw) as { v: number }; });
  assert.equal(cache.read(file), null);
  writeFileSync(file, JSON.stringify({ v: 1 }));
  const first = cache.read(file);
  assert.deepEqual(first, { v: 1 });
  assert.equal(cache.read(file), first);
  assert.equal(parses, 1);
  writeFileSync(file, JSON.stringify({ v: 2 }));
  assert.deepEqual(cache.read(file), { v: 2 });
  writeFileSync(file + ".tmp", JSON.stringify({ v: 3 }));
  renameSync(file + ".tmp", file);
  assert.deepEqual(cache.read(file), { v: 3 });
  rmSync(file);
  assert.equal(cache.read(file), null);
});

test("stat cache: il limite tiene la mappa limitata", t => {
  const root = mkdtempSync(join(tmpdir(), "talos-stat-cache-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  let parses = 0;
  const cache = createStatCache(raw => { parses++; return raw; }, 2);
  for (const name of ["a", "b", "c"]) writeFileSync(join(root, name), name);
  for (const name of ["a", "b", "c"]) cache.read(join(root, name));
  cache.read(join(root, "a"));
  assert.equal(parses, 4);
});
