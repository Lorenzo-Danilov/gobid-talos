import { test } from "node:test";
import assert from "node:assert/strict";
import { buttonFace, buttonPalette, detailsFace, errorFace, linkDetailsButtons, renderLinkButtons } from "../src/tui/link-button.js";
import { disclosureRow } from "../src/tui/disclosure.js";
import { BUILTIN_THEMES, findTheme, tokenAnsi } from "../src/tui/theme.js";

test("i pulsanti prendono i colori del tema: fondo della selezione e testo in accento, invertiti al passaggio", () => {
  const paper = findTheme(BUILTIN_THEMES, "gobidgroup-light")!;
  const palette = buttonPalette(paper);
  const face = buttonFace("+ Show details", palette);
  assert.ok(face.includes(tokenAnsi(paper, "selectedBg", true)) && face.includes(tokenAnsi(paper, "accent")));
  assert.doesNotMatch(face, /48;2;40;42;54/, "niente grigio scuro fisso in tema chiaro");
  const link = "\x1b]8;;talos-next:1\x1b\\[ Next step ]\x1b]8;;\x1b\\";
  const hovered = renderLinkButtons([link], { x: 3, y: 1 }, palette).rows[0]!;
  assert.ok(hovered.includes(tokenAnsi(paper, "accent", true)));
  assert.ok(errorFace("errore", 10, palette).includes(tokenAnsi(paper, "error")));
  assert.match(buttonFace("x"), /48;2;40;42;54/, "senza tema resta il default storico");
});

test("i dettagli sono testo cliccabile senza fondo e non cambiano il colore dei pulsanti", () => {
  for (const spec of [undefined, ...BUILTIN_THEMES]) {
    const palette = buttonPalette(spec), face = detailsFace("▸ dettagli", palette);
    assert.doesNotMatch(face, /48;|\[ /, `${spec?.name}: niente riquadro`);
    assert.notEqual(palette.detailsHover, palette.details);
    const row = linkDetailsButtons(" └  ok  " + face, palette);
    const { rows, links } = renderLinkButtons([row], { x: 9, y: 1 }, palette);
    assert.equal(links[0]!.href, "talos-details:toggle");
    assert.ok(rows[0]!.includes(palette.detailsHover!), "si accende al passaggio");
  }
  assert.match(buttonFace("x"), /48;2;40;42;54/, "il fondo dei pulsanti resta invariato");
});

test("i titoli piegabili tolgono anche i nuovi glifi di stato", () => {
  for (const glyph of ["●", "✓", "×", "◇"]) assert.doesNotMatch(disclosureRow(`${glyph} Bash  echo one`, 60, false), new RegExp(`\\${glyph}|${glyph}`));
});
