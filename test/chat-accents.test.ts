import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_UI } from "../src/core/config.js";
import { makeTheme } from "../src/tui/branding.js";
import { chatAccents, edgeLight } from "../src/tui/chat-accents.js";
import { shimmerText } from "../src/tui/compaction-status.js";
import { renderLinkButtons } from "../src/tui/link-button.js";
import { renderMarkdown } from "../src/tui/markdown.js";
import { luminance } from "../src/tui/pet-landscape.js";
import type { Rgb } from "../src/tui/rgb.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
import { BUILTIN_THEMES, GOBIDGROUP_AMETHYST, GOBIDGROUP_DARK } from "../src/tui/theme.js";

const SAMPLE = "# Titolo `codice`\n\n### Sezione\n\n> citazione\n\n- [x] fatto\n- [ ] da fare con un testo abbastanza lungo\n\n---\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n```ts\nconst x = 1\n```";

function color(text: string, kind: 38 | 48): Rgb {
  const match = new RegExp(`\\x1b\\[${kind};2;(\\d+);(\\d+);(\\d+)m`).exec(text);
  assert.ok(match, "missing color in " + JSON.stringify(text));
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function contrast(a: Rgb, b: Rgb): number {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (high + 0.05) / (low + 0.05);
}

test("inline code and code headers stay readable on every built-in theme", () => {
  for (const spec of BUILTIN_THEMES) {
    const chat = chatAccents(spec);
    for (const [name, text] of [["inline", chat.inlineCode("x")], ["header", chat.codeHeader("ts")]] as const)
      assert.ok(contrast(color(text, 38), color(text, 48)) >= 4.5, `${spec.name} ${name}: ${contrast(color(text, 38), color(text, 48))}`);
  }
});

test("decorated markdown fits every width and keeps its text", () => {
  for (const spec of BUILTIN_THEMES) for (const width of [12, 24, 60, 120]) {
    const rows = renderMarkdown(SAMPLE, { width, theme: makeTheme(DEFAULT_UI, spec) });
    assert.ok(rows.every(row => terminalWidth(row) <= width), `${spec.name} ${width}`);
    const text = plainText(rows.join("\n"));
    assert.match(text, /✓ fatto/);
    assert.match(text, /○ da fare/);
    assert.doesNotMatch(text, /\[x\]|\[ \]/);
  }
});

test("only the first two heading levels get a rule", () => {
  const theme = makeTheme(DEFAULT_UI, GOBIDGROUP_DARK);
  assert.equal(renderMarkdown("## Titolo", { width: 40, theme }).length, 2);
  assert.equal(renderMarkdown("### Titolo", { width: 40, theme }).length, 1);
});

test("the composer edge is still when idle and moves only while working", () => {
  const { edge } = chatAccents(GOBIDGROUP_AMETHYST);
  assert.equal(edge(0, 0, false), edge(1, 9, false));
  assert.notEqual(edge(0, 0, true), edge(0, 7, true));
  assert.equal(plainText(edge(0, 3, true)), plainText(edge(0, 3, false)));
  for (let frame = 0; frame < 40; frame++) assert.ok(edgeLight(1, frame) >= 0 && edgeLight(1, frame) <= 1);
});

test("the working label glows with the theme accent without moving", () => {
  const { glow } = chatAccents(GOBIDGROUP_AMETHYST);
  assert.equal(plainText(shimmerText("elaboro", 4, glow)), "elaboro");
  assert.notEqual(shimmerText("elaboro", 4, glow), shimmerText("elaboro", 4));
});

test("the pinned prompt keeps its own colors until the pointer is on it", () => {
  const label = "\x1b[48;2;1;2;3mrichiesta\x1b[0m";
  const row = `\x1b]8;;talos-prompt:7\x1b\\${label}\x1b]8;;\x1b\\`;
  const idle = renderLinkButtons([row]);
  assert.ok(idle.rows[0]!.includes(label));
  assert.equal(idle.links[0]!.href, "talos-prompt:7");
  assert.ok(!renderLinkButtons([row], { x: 2, y: 1 }).rows[0]!.includes("48;2;1;2;3"));
});
