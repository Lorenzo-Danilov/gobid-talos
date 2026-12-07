import { test } from "node:test";
import assert from "node:assert/strict";
import { animatedWelcome } from "../src/tui/animated-welcome.js";
import { makeTheme, type TuiTheme } from "../src/tui/branding.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";
import type { TalosUiConfig } from "../src/core/config.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
import { renderBlockLogo } from "../src/tui/logo.js";

const plain = new Proxy({}, { get: () => (s: string) => s }) as TuiTheme;
test("logo and text share the same center and fit after resizing", () => {
  for (const [width, height] of [[80, 30], [54, 23], [32, 14], [20, 9], [8, 3], [1, 1], [0, 0]]) {
    const lines = animatedWelcome(width!, height!, 0, plain);
    assert.ok(lines.length <= height!);
    for (const line of lines) assert.ok(terminalWidth(line) <= Math.max(0, width! - 1));
    if (width! < 45) {
      assert.ok(!lines.some(line => /[#.+]/.test(line)), "narrow windows omit the artwork");
      continue;
    }
    const art = lines.filter(line => /[#.+]/.test(line));
    const left = Math.min(...art.map(line => line.search(/\S/)));
    const right = Math.max(...art.map(line => line.trimEnd().length));
    const title = lines.find(line => line.includes("GOBIDGROUP TALOS"))!;
    const titleCenter = (title.search(/\S/) + title.trimEnd().length) / 2;
    assert.ok(Math.abs((left + right) / 2 - titleCenter) <= 0.5);
  }
});

test("animation changes color while keeping logo geometry and text stable", () => {
  const theme = makeTheme({} as TalosUiConfig, GOBIDGROUP_DARK);
  const first = animatedWelcome(80, 30, 12, theme);
  const next = animatedWelcome(80, 30, 30, theme);
  assert.notDeepEqual(first, next);
  assert.deepEqual(first.map(plainText), next.map(plainText));
});

test("SVG inner contours stay hollow and separate paths fill independently", () => {
  const svg = '<svg viewBox="0 0 10 10"><path d="M0 0 L10 0 L10 10 L0 10 Z M2 2 L2 8 L8 8 L8 2 Z"/><path d="M4 4 L6 4 L6 6 L4 6 Z"/></svg>';
  const lines = renderBlockLogo(svg, { columns: 10, rows: 5, samples: 4, ansi: false });
  assert.equal(lines[2]![0], "█");
  assert.equal(lines[2]![2], " ");
  assert.equal(lines[2]![4], "█");
});
