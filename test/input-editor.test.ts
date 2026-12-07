import { test } from "node:test";
import assert from "node:assert/strict";
import { wrapInput, clipVisible } from "../src/tui/bottom-input.js";

test("clipVisible: chiude l'hyperlink OSC 8 quando tronca (anti-bleed)", () => {
  const link = "\x1b]8;;file:///x/molto/lungo\x1b\\etichetta-lunga\x1b]8;;\x1b\\";
  const out = clipVisible("  " + link, 6);
  assert.match(out, /\x1b\]8;;\x1b\\$/);
});

test("clipVisible: non altera righe piu' corte del max", () => {
  assert.equal(clipVisible("ciao", 10), "ciao");
});

test("wrapInput: spezza in righe da tw caratteri", () => {
  const r = wrapInput("0123456789", 0, 4);
  assert.deepEqual(r.rows, ["0123", "4567", "89"]);
  assert.equal(r.crow, 0);
  assert.equal(r.ccol, 0);
});

test("wrapInput: cursore al centro mappa a (riga, col)", () => {
  const r = wrapInput("0123456789", 6, 4);
  assert.equal(r.crow, 1);
  assert.equal(r.ccol, 2);
});

test("wrapInput: cursore a fine riga piena crea riga vuota nuova", () => {
  const r = wrapInput("01234567", 8, 4);
  assert.deepEqual(r.rows, ["0123", "4567", ""]);
  assert.equal(r.crow, 2);
  assert.equal(r.ccol, 0);
});

test("wrapInput: buffer vuoto = una riga vuota", () => {
  const r = wrapInput("", 0, 10);
  assert.deepEqual(r.rows, [""]);
  assert.equal(r.crow, 0);
});

test('wrapInput: explicit newlines and trailing empty lines retain real buffer offsets',()=>{
 const wrapped=wrapInput('abc\ndefgh\n',10,20);
 assert.deepEqual(wrapped.rows,['abc','defgh','']);assert.deepEqual(wrapped.starts,[0,4,10]);
 assert.equal(wrapped.crow,2);assert.equal(wrapped.ccol,0);
});
