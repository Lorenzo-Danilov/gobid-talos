import { test } from "node:test";
import assert from "node:assert/strict";
import { buttonFace, buttonPalette, detailsFace, errorFace, renderLinkButtons } from "../src/tui/link-button.js";
import { disclosureRow } from "../src/tui/disclosure.js";
import { BUILTIN_THEMES, findTheme, tokenAnsi } from "../src/tui/theme.js";

test("i pulsanti prendono i colori del tema: fondo della selezione e testo in accento, invertiti al passaggio", () => {
  const paper = findTheme(BUILTIN_THEMES, "gobidgroup-light")!;
  const palette = buttonPalette(paper);
  const face = buttonFace("+ Show details", palette);
  assert.ok(face.includes(tokenAnsi(paper, "selectedBg", true)) && face.includes(tokenAnsi(paper, "accent")));
  assert.doesNotMatch(face, /48;2;40;42;54/, "niente grigio scuro fisso in tema chiaro");
  const link = "\x1b]8;;talos-process:shell1\x1b\\[ Show full output ]\x1b]8;;\x1b\\";
  const hovered = renderLinkButtons([link], { x: 3, y: 1 }, palette).rows[0]!;
  assert.ok(hovered.includes(tokenAnsi(paper, "accent", true)));
  assert.ok(errorFace("errore", 10, palette).includes(tokenAnsi(paper, "error")));
  assert.match(buttonFace("x"), /48;2;40;42;54/, "senza tema resta il default storico");
});

test("i pulsanti dei dettagli hanno un fondo grigio proprio e non cambiano il colore condiviso col prompt", () => {
  const plain = detailsFace("+ Show details");
  assert.match(plain, /48;2;77;85;97/);
  assert.doesNotMatch(plain, /48;2;40;42;54/);
  assert.match(buttonFace("x"), /48;2;40;42;54/, "il fondo condiviso resta invariato");
  const paper = findTheme(BUILTIN_THEMES, "gobidgroup-light")!;
  const themed = detailsFace("+ Show details", buttonPalette(paper));
  assert.ok(themed.includes(tokenAnsi(paper, "toolDiffBorder", true)));
  assert.ok(!themed.includes(tokenAnsi(paper, "selectedBg", true)));
  assert.ok(buttonFace("x", buttonPalette(paper)).includes(tokenAnsi(paper, "selectedBg", true)));
});

test("i titoli piegabili tolgono anche i nuovi glifi di stato", () => {
  for (const glyph of ["●", "✓", "×", "◇"]) assert.doesNotMatch(disclosureRow(`${glyph} Bash  echo one`, 60, false), new RegExp(`\\${glyph}|${glyph}`));
});
