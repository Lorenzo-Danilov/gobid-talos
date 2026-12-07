import { test } from "node:test";
import assert from "node:assert/strict";
import {
  toolCategory,
  paintToolName,
  paintCategoryName,
  pulseGlyph,
  pulseToolName,
  pulseDot,
} from "../src/tui/tool-style.js";

const stripAnsi = (s: string): string => s.replace(/\x1b\[[0-9;]*m/g, "");

test("toolCategory: mappa i tool noti, fallback misc", () => {
  assert.equal(toolCategory("read_file"), "read");
  assert.equal(toolCategory("write_file"), "write");
  assert.equal(toolCategory("edit_file"), "write");
  assert.equal(toolCategory("bash"), "shell");
  assert.equal(toolCategory("grep"), "search");
  assert.equal(toolCategory("web_fetch"), "web");
  assert.equal(toolCategory("gobidgroup_plan"), "danilov");
  assert.equal(toolCategory("kingdoms_warm"), "kingdom");
  assert.equal(toolCategory("ask_user"), "ask");
  assert.equal(toolCategory("image_generate"), "image");
  assert.equal(toolCategory("qualcosa_di_ignoto"), "misc");
});

test("paintToolName: avvolge il label e preserva il testo", () => {
  const out = paintToolName("read_file", "Read");
  assert.match(out, /^\x1b\[38;2;\d+;\d+;\d+m/);
  assert.match(out, /\x1b\[0m$/);
  assert.equal(stripAnsi(out), "Read");
});

test("paintToolName: categorie diverse hanno colori diversi", () => {
  const read = paintToolName("read_file", "X");
  const write = paintToolName("write_file", "X");
  const shell = paintToolName("bash", "X");
  assert.notEqual(read, write);
  assert.notEqual(write, shell);
  assert.notEqual(read, shell);
});

test("paintCategoryName: equivale a paintToolName per la stessa categoria", () => {
  assert.equal(paintCategoryName("shell", "Git"), paintToolName("bash", "Git"));
});

test("pulseToolName/Glyph: il colore cambia tra i frame (animazione)", () => {
  const a = pulseToolName("read_file", "Read", 0);
  const b = pulseToolName("read_file", "Read", 4);
  assert.notEqual(a, b);
  assert.equal(stripAnsi(a), "Read");
  assert.equal(stripAnsi(b), "Read");

  const g0 = pulseGlyph("read_file", 0);
  const g1 = pulseGlyph("read_file", 1);
  assert.notEqual(stripAnsi(g0), stripAnsi(g1));
});

test("pulseDot: bullet ● stabile, colore che respira tra i frame", () => {
  const d0 = pulseDot("gobidgroup_mark", 0);
  const d6 = pulseDot("gobidgroup_mark", 6);
  assert.equal(stripAnsi(d0), "●");
  assert.equal(stripAnsi(d6), "●");
  assert.notEqual(d0, d6);
});
